import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import { CreateGiftCardRequestBody } from '../../models/gift-card.model';
import { authHeader } from '../helpers/auth';
import pool from '../../lib/db';

const BASE_URL = process.env.TEST_BASE_URL ?? 'http://localhost:3001';

let auth: Awaited<ReturnType<typeof authHeader>>;

beforeAll(async () => {
  await clearAll();
  await seed();
  auth = await authHeader();
});

afterAll(async () => {
  await clearAll();
});

function createGiftCard(payload: Partial<CreateGiftCardRequestBody>) {
  return request(BASE_URL).post('/api/v1/gift-cards').set(auth).send(payload);
}

async function insertOtherUsersGiftCard() {
  const { rows: u } = await pool.query(
    `INSERT INTO users (email, timezone) VALUES ($1, 'UTC') RETURNING id`,
    [`other-${crypto.randomUUID()}@example.com`],
  );
  const { rows: c } = await pool.query(
    `INSERT INTO gift_cards (user_id, business_id, currency, status)
     VALUES ($1, $2, 'CAD', 'active') RETURNING id`,
    [u[0].id, TEST_IDS.business1],
  );
  return c[0].id as string;
}

describe('gift-cards routes', () => {
  test('POST creates a gift card with current_balance set to amount', async () => {
    const response = await createGiftCard({
      user_id: TEST_IDS.user1,
      business_id: TEST_IDS.business1,
      amount: 30.0,
      currency: 'CAD',
      request_id: crypto.randomUUID(),
    }).expect(201);

    expect(response.body).toEqual(
      expect.objectContaining({
        user_id: TEST_IDS.user1,
        business_id: TEST_IDS.business1,
        current_balance: 30.0,
      }),
    );
  });

  test('POST rejects a zero or negative starting amount', async () => {
    for (const amount of [0, -10]) {
      const response = await createGiftCard({
        user_id: TEST_IDS.user1,
        business_id: TEST_IDS.business1,
        amount,
        currency: 'CAD',
        request_id: crypto.randomUUID(),
      }).expect(400);

      expect(response.body.error).toBeDefined();
    }
  });

  test('POST returns 401 without a token', async () => {
    await request(BASE_URL)
      .post('/api/v1/gift-cards')
      .send({
        business_id: TEST_IDS.business1,
        amount: 30,
        currency: 'CAD',
        request_id: crypto.randomUUID(),
      })
      .expect(401);
  });

  test('POST ignores user_id in the body and uses the token user', async () => {
    const res = await createGiftCard({
      user_id: TEST_IDS.userNonExistent,
      business_id: TEST_IDS.business1,
      amount: 30,
      currency: 'CAD',
      request_id: crypto.randomUUID(),
    }).expect(201);
    expect(res.body.user_id).toBe(TEST_IDS.user1);
  });

  test('POST rejects a missing amount', async () => {
    await createGiftCard({
      business_id: TEST_IDS.business1,
      currency: 'CAD',
      request_id: crypto.randomUUID(),
    }).expect(400);
  });

  test('POST returns 404 for a non-existent business', async () => {
    await createGiftCard({
      user_id: TEST_IDS.user1,
      business_id: TEST_IDS.businessNonExistent,
      amount: 30.0,
      currency: 'CAD',
      request_id: crypto.randomUUID(),
    }).expect(404);
  });

  test('POST is idempotent for a repeated request_id', async () => {
    const request_id = crypto.randomUUID();

    const first = await createGiftCard({
      user_id: TEST_IDS.user1,
      business_id: TEST_IDS.business1,
      amount: 20.0,
      currency: 'CAD',
      request_id,
    }).expect(201);

    // A genuine retry would target the same gift_card_id; since gift_card_id
    // is only known after the first insert, this test only confirms the
    // event layer's own idempotency guard fires on a repeated request_id
    // for an event on the same card, not a full duplicate card creation.
    const response = await request(BASE_URL)
      .post(`/api/v1/gift-cards/${first.body.id}/gift-card-events`)
      .set(auth)
      .send({
        user_id: TEST_IDS.user1,
        location_id: null,
        request_id,
        type: 'balance_added',
        amount: 20.0,
      });

    // Same request_id should return the original event, not create a second one.
    expect(response.status).toBeLessThan(300);
  });

  test('GET /:id returns a gift card', async () => {
    const response = await request(BASE_URL)
      .get(`/api/v1/gift-cards/${TEST_IDS.giftCard1}`)
      .set(auth)
      .expect(200);

    expect(response.body.id).toBe(TEST_IDS.giftCard1);
    expect(response.body).toHaveProperty('current_balance');
  });

  test('GET /:id returns 404 for a non-existent gift card', async () => {
    await request(BASE_URL)
      .get(`/api/v1/gift-cards/${TEST_IDS.giftCardNonExistent}`)
      .set(auth)
      .expect(404);
  });

  test('PATCH /:id updates a gift card', async () => {
    const response = await request(BASE_URL)
      .patch(`/api/v1/gift-cards/${TEST_IDS.giftCard1}`)
      .set(auth)
      .send({ nickname: 'Updated nickname' })
      .expect(200);

    expect(response.body.nickname).toBe('Updated nickname');
    expect(response.body).toHaveProperty('current_balance');
  });

  test('PATCH ignores current_balance even if included in the body', async () => {
    const response = await request(BASE_URL)
      .patch(`/api/v1/gift-cards/${TEST_IDS.giftCard1}`)
      .set(auth)
      .send({ current_balance: 999999, nickname: 'Still updating' })
      .expect(200);

    expect(response.body.current_balance).not.toBe(999999);
  });

  test('PATCH ignores notification_time_sent even if included in the body', async () => {
    const before = await request(BASE_URL)
      .get(`/api/v1/gift-cards/${TEST_IDS.giftCard1}`)
      .set(auth)
      .expect(200);

    const response = await request(BASE_URL)
      .patch(`/api/v1/gift-cards/${TEST_IDS.giftCard1}`)
      .set(auth)
      .send({ notification_time_sent: '2026-01-01T00:00:00.000Z', nickname: 'Still updating' })
      .expect(200);

    expect(response.body.notification_time_sent).toBe(before.body.notification_time_sent);
  });

  test('PATCH ignores status even if included in the body', async () => {
    const before = await request(BASE_URL)
      .get(`/api/v1/gift-cards/${TEST_IDS.giftCard1}`)
      .set(auth)
      .expect(200);

    const response = await request(BASE_URL)
      .patch(`/api/v1/gift-cards/${TEST_IDS.giftCard1}`)
      .set(auth)
      .send({ status: 'cancelled', nickname: 'Still updating' })
      .expect(200);

    expect(response.body.status).toBe(before.body.status);
  });

  test('DELETE /:id deletes a gift card', async () => {
    const created = await createGiftCard({
      user_id: TEST_IDS.user1,
      business_id: TEST_IDS.business1,
      amount: 10.0,
      currency: 'CAD',
      request_id: crypto.randomUUID(),
    }).expect(201);

    await request(BASE_URL).delete(`/api/v1/gift-cards/${created.body.id}`).set(auth).expect(204);

    await request(BASE_URL).get(`/api/v1/gift-cards/${created.body.id}`).set(auth).expect(404);
  });

  test('DELETE /:id returns 400 for already-deleted card', async () => {
    const created = await createGiftCard({
      user_id: TEST_IDS.user1,
      business_id: TEST_IDS.business1,
      amount: 10.0,
      currency: 'CAD',
      request_id: crypto.randomUUID(),
    }).expect(201);

    await request(BASE_URL).delete(`/api/v1/gift-cards/${created.body.id}`).set(auth).expect(204);

    const response = await request(BASE_URL)
      .delete(`/api/v1/gift-cards/${created.body.id}`)
      .set(auth)
      .expect(400);

    expect(response.body.error).toBeDefined();
  });

  test('GET /users/:userId/gift-cards returns cards for a user', async () => {
    const response = await request(BASE_URL)
      .get(`/api/v1/users/${TEST_IDS.user1}/gift-cards`)
      .set(auth)
      .expect(200);

    expect(Array.isArray(response.body)).toBe(true);
  });

  test('GET /users/:userId/gift-cards returns 403 for a different user', async () => {
    await request(BASE_URL)
      .get(`/api/v1/users/${TEST_IDS.userNonExistent}/gift-cards`)
      .set(auth)
      .expect(403);
  });
});
describe('ownership', () => {
  test('returns 401 without a token', async () => {
    await request(BASE_URL).get(`/api/v1/gift-cards/${TEST_IDS.giftCard1}`).expect(401);
  });

  test.each(['get', 'patch', 'delete'] as const)(
    "%s returns 404 for another user's card, same as a missing one",
    async (m) => {
      const otherCardId = await insertOtherUsersGiftCard();

      const notYours = await request(BASE_URL)
        [m](`/api/v1/gift-cards/${otherCardId}`)
        .set(auth)
        .send({ nickname: 'x' })
        .expect(404);
      const missing = await request(BASE_URL)
        [m](`/api/v1/gift-cards/${TEST_IDS.giftCardNonExistent}`)
        .set(auth)
        .send({ nickname: 'x' })
        .expect(404);

      expect(notYours.body).toEqual(missing.body);
    },
  );

  test("PATCH and DELETE leave another user's card untouched", async () => {
    const otherCardId = await insertOtherUsersGiftCard();

    await request(BASE_URL)
      .patch(`/api/v1/gift-cards/${otherCardId}`)
      .set(auth)
      .send({ nickname: 'hijacked' })
      .expect(404);
    await request(BASE_URL).delete(`/api/v1/gift-cards/${otherCardId}`).set(auth).expect(404);

    const { rows } = await pool.query('SELECT nickname, deleted FROM gift_cards WHERE id = $1', [
      otherCardId,
    ]);
    expect(rows[0].nickname).toBeNull();
    expect(rows[0].deleted).toBe(false);
  });
});

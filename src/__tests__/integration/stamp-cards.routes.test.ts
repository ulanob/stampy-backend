import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import { CreateStampCardInput } from '../../models/stamp-card.model';
import { authHeader } from '../helpers/auth';
import pool from '../../lib/db';

let auth: Awaited<ReturnType<typeof authHeader>>;

const BASE_URL = process.env.TEST_BASE_URL ?? 'http://localhost:3001';

beforeAll(async () => {
  await clearAll();
  await seed();
  auth = await authHeader();
});

afterAll(async () => {
  await clearAll();
});

function createCard(payload: Partial<CreateStampCardInput>) {
  return request(BASE_URL).post('/api/v1/stamp-cards').set(auth).send(payload);
}

async function insertOtherUsersCard() {
  const { rows: u } = await pool.query(
    `INSERT INTO users (email, timezone) VALUES ($1, 'UTC') RETURNING id`,
    [`other-${crypto.randomUUID()}@example.com`],
  );
  const { rows: c } = await pool.query(
    `INSERT INTO stamp_cards (user_id, business_id, stamps_needed) VALUES ($1, $2, 5) RETURNING id`,
    [u[0].id, TEST_IDS.business1],
  );
  return c[0].id as string;
}

describe('stamp-cards routes', () => {
  test('POST creates a stamp card', async () => {
    const response = await createCard({
      user_id: TEST_IDS.user1,
      business_id: TEST_IDS.business1,
      stamps_needed: 10,
    })
      .set(auth)
      .expect(201);
    expect(response.body).toEqual(
      expect.objectContaining({
        user_id: TEST_IDS.user1,
        business_id: TEST_IDS.business1,
        stamps_needed: 10,
        stamps_acquired: 0,
      }),
    );
  });
  test('POST returns 401 without a token', async () => {
    await request(BASE_URL)
      .post('/api/v1/stamp-cards')
      .send({ business_id: TEST_IDS.business1, stamps_needed: 10 })
      .expect(401);
  });

  test('POST ignores user_id in the body and uses the token user', async () => {
    const res = await createCard({
      user_id: TEST_IDS.userNonExistent,
      business_id: TEST_IDS.business1,
      stamps_needed: 10,
    }).expect(201);
    expect(res.body.user_id).toBe(TEST_IDS.user1);
  });

  test('POST rejects a missing stamps_needed', async () => {
    await createCard({ business_id: TEST_IDS.business1 }).expect(400);
  });
  test('POST returns 404 for a non-existent business', async () => {
    await createCard({
      user_id: TEST_IDS.user1,
      business_id: TEST_IDS.businessNonExistent,
      stamps_needed: 10,
    })
      .set(auth)
      .expect(404);
  });
  test('POST rejects a zero, negative or fractional stamps_needed', async () => {
    for (const stamps_needed of [0, -5, 2.5]) {
      const response = await createCard({
        business_id: TEST_IDS.business1,
        stamps_needed,
      }).expect(400);

      expect(response.body.error).toBeDefined();
    }
  });
  test('GET /:id returns a stamp card', async () => {
    const response = await request(BASE_URL)
      .get(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`)
      .set(auth)
      .expect(200);
    expect(response.body.id).toBe(TEST_IDS.stampCard1);
  });
  test('GET /:id returns 404 for a non-existent card', async () => {
    await request(BASE_URL)
      .get(`/api/v1/stamp-cards/${TEST_IDS.stampCardNonExistent}`)
      .set(auth)
      .expect(404);
  });
  test('PATCH /:id updates a stamp card', async () => {
    const response = await request(BASE_URL)
      .patch(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`)
      .set(auth)
      .send({ nickname: 'Updated nickname' })
      .expect(200);
    expect(response.body.nickname).toBe('Updated nickname');
  });
  test('PATCH ignores stamps_needed even if included in the body', async () => {
    const before = await request(BASE_URL)
      .get(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`)
      .set(auth)
      .expect(200);
    const response = await request(BASE_URL)
      .patch(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`)
      .set(auth)
      .send({ stamps_needed: 999, nickname: 'Still updating' })
      .expect(200);
    expect(response.body.stamps_needed).toBe(before.body.stamps_needed);
  });
  test('PATCH ignores status even if included in the body', async () => {
    const before = await request(BASE_URL)
      .get(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`)
      .set(auth)
      .expect(200);

    const response = await request(BASE_URL)
      .patch(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`)
      .send({ status: 'redeemed', nickname: 'Still updating' })
      .set(auth)
      .expect(200);

    expect(response.body.status).toBe(before.body.status);
  });
  test('PATCH ignores stamps_acquired even if included in the body', async () => {
    const before = await request(BASE_URL)
      .get(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`)
      .set(auth)
      .expect(200);

    const response = await request(BASE_URL)
      .patch(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`)
      .send({ stamps_acquired: 999, nickname: 'Still updating' })
      .set(auth)
      .expect(200);

    expect(response.body.stamps_acquired).toBe(before.body.stamps_acquired);
  });
  test('PATCH ignores business_id even if included in the body', async () => {
    const before = await request(BASE_URL)
      .get(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`)
      .set(auth)
      .expect(200);

    const response = await request(BASE_URL)
      .patch(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`)
      .send({ business_id: TEST_IDS.business2, nickname: 'Still updating' })
      .set(auth)
      .expect(200);

    expect(response.body.business_id).toBe(before.body.business_id);
  });
  test('PATCH ignores notification_time_sent even if included in the body', async () => {
    const before = await request(BASE_URL)
      .get(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`)
      .set(auth)
      .expect(200);

    const response = await request(BASE_URL)
      .patch(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`)
      .send({ notification_time_sent: '2026-01-01T00:00:00.000Z', nickname: 'Still updating' })
      .set(auth)
      .expect(200);

    expect(response.body.notification_time_sent).toBe(before.body.notification_time_sent);
  });
  test('DELETE /:id deletes a stamp card', async () => {
    const created = await createCard({
      user_id: TEST_IDS.user1,
      business_id: TEST_IDS.business1,
      stamps_needed: 5,
    })
      .set(auth)
      .expect(201);
    await request(BASE_URL).delete(`/api/v1/stamp-cards/${created.body.id}`).set(auth).expect(204);
    await request(BASE_URL).get(`/api/v1/stamp-cards/${created.body.id}`).set(auth).expect(404);
  });
  test('DELETE /:id returns 400 for already-deleted card', async () => {
    const created = await createCard({
      user_id: TEST_IDS.user1,
      business_id: TEST_IDS.business1,
      stamps_needed: 5,
    })
      .set(auth)
      .expect(201);
    await request(BASE_URL).delete(`/api/v1/stamp-cards/${created.body.id}`).set(auth).expect(204);
    const response = await request(BASE_URL)
      .delete(`/api/v1/stamp-cards/${created.body.id}`)
      .set(auth)
      .expect(400);
    expect(response.body.error).toBeDefined();
  });
  test('GET /users/:userId/stamp-cards returns cards for a user', async () => {
    const response = await request(BASE_URL)
      .get(`/api/v1/users/${TEST_IDS.user1}/stamp-cards`)
      .set(auth)
      .expect(200);
    expect(Array.isArray(response.body)).toBe(true);
  });
  test('GET /users/:userId/stamp-cards returns 403 for a different user', async () => {
    await request(BASE_URL)
      .get(`/api/v1/users/${TEST_IDS.userNonExistent}/stamp-cards`)
      .set(auth)
      .expect(403);
  });
});

describe('ownership', () => {
  test('returns 401 without a token', async () => {
    await request(BASE_URL).get(`/api/v1/stamp-cards/${TEST_IDS.stampCard1}`).expect(401);
  });

  test.each(['get', 'patch', 'delete'] as const)(
    "%s returns 404 for another user's card, same as a missing one",
    async (m) => {
      const otherCardId = await insertOtherUsersCard();

      const notYours = await request(BASE_URL)
        [m](`/api/v1/stamp-cards/${otherCardId}`)
        .set(auth)
        .send({ nickname: 'x' })
        .expect(404);
      const missing = await request(BASE_URL)
        [m](`/api/v1/stamp-cards/${TEST_IDS.stampCardNonExistent}`)
        .set(auth)
        .send({ nickname: 'x' })
        .expect(404);

      expect(notYours.body).toEqual(missing.body);
    },
  );

  test("PATCH and DELETE leave another user's card untouched", async () => {
    const otherCardId = await insertOtherUsersCard();

    await request(BASE_URL)
      .patch(`/api/v1/stamp-cards/${otherCardId}`)
      .set(auth)
      .send({ nickname: 'hijacked' })
      .expect(404);
    await request(BASE_URL).delete(`/api/v1/stamp-cards/${otherCardId}`).set(auth).expect(404);

    const { rows } = await pool.query('SELECT nickname, deleted FROM stamp_cards WHERE id = $1', [
      otherCardId,
    ]);
    expect(rows[0].nickname).toBeNull();
    expect(rows[0].deleted).toBe(false);
  });

  test('users/:userId/stamp-cards/:cardId returns 404 for another user card', async () => {
    const otherCardId = await insertOtherUsersCard();
    await request(BASE_URL)
      .get(`/api/v1/users/${TEST_IDS.user1}/stamp-cards/${otherCardId}`)
      .set(auth)
      .expect(404);
  });
});

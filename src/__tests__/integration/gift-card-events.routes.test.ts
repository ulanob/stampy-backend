import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import { CreateGiftCardEventInput } from '../../models/gift-card-event.model';
import pool from '../../lib/db';
import { authHeader } from '../helpers/auth';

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

const eventsUrl = (cardId: string) => `/api/v1/gift-cards/${cardId}/gift-card-events`;

function createEvent(cardId: string, payload: Partial<CreateGiftCardEventInput>) {
  return request(BASE_URL).post(eventsUrl(cardId)).set(auth).send(payload);
}

async function balanceOf(cardId: string) {
  const res = await request(BASE_URL).get(`/api/v1/gift-cards/${cardId}`).set(auth).expect(200);
  return res.body.current_balance as number;
}

async function insertOtherUsersCardWithEvent() {
  const { rows: u } = await pool.query(
    `INSERT INTO users (email, timezone) VALUES ($1, 'UTC') RETURNING id`,
    [`other-${crypto.randomUUID()}@example.com`],
  );
  const { rows: c } = await pool.query(
    `INSERT INTO gift_cards (user_id, business_id, currency, status)
     VALUES ($1, $2, 'CAD', 'active') RETURNING id`,
    [u[0].id, TEST_IDS.business1],
  );
  const requestId = crypto.randomUUID();
  await pool.query(
    `INSERT INTO gift_card_events (gift_card_id, user_id, request_id, type, amount)
     VALUES ($1, $2, $3, 'balance_added', 20)`,
    [c[0].id, u[0].id, requestId],
  );
  return { cardId: c[0].id as string, requestId };
}

describe('gift-card-events routes', () => {
  test('POST creates a balance_added event and updates the derived balance', async () => {
    const before = await balanceOf(TEST_IDS.giftCard1);
    const requestId = crypto.randomUUID();

    const res = await createEvent(TEST_IDS.giftCard1, {
      location_id: null,
      request_id: requestId,
      type: 'balance_added',
      amount: 10,
    }).expect(201);

    expect(res.body).toEqual(
      expect.objectContaining({
        gift_card_id: TEST_IDS.giftCard1,
        user_id: TEST_IDS.user1,
        type: 'balance_added',
        amount: 10,
        request_id: requestId,
      }),
    );
    expect(await balanceOf(TEST_IDS.giftCard1)).toBe(before + 10);
  });

  test('POST is idempotent: same request_id returns the original event and does not double-apply', async () => {
    const before = await balanceOf(TEST_IDS.giftCard1);
    const payload = {
      location_id: null,
      request_id: crypto.randomUUID(),
      type: 'balance_added' as const,
      amount: 5,
    };

    const first = await createEvent(TEST_IDS.giftCard1, payload).expect(201);
    const second = await createEvent(TEST_IDS.giftCard1, payload).expect(201);

    expect(second.body.id).toBe(first.body.id);
    expect(await balanceOf(TEST_IDS.giftCard1)).toBe(before + 5);
  });

  test('POST rejects a redemption larger than the balance', async () => {
    const res = await createEvent(TEST_IDS.giftCard1, {
      location_id: null,
      request_id: crypto.randomUUID(),
      type: 'balance_redeemed',
      amount: 999999,
    }).expect(400);
    expect(res.body.error).toBeDefined();
  });

  test('POST returns 404 for a non-existent gift card', async () => {
    await createEvent(TEST_IDS.giftCardNonExistent, {
      location_id: null,
      request_id: crypto.randomUUID(),
      type: 'balance_added',
      amount: 1,
    }).expect(404);
  });

  test('GET returns events for the token user card', async () => {
    const res = await request(BASE_URL).get(eventsUrl(TEST_IDS.giftCard1)).set(auth).expect(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
  });

  test('GET with request_id returns the matching event, and 404 for an unknown one', async () => {
    const requestId = crypto.randomUUID();
    const created = await createEvent(TEST_IDS.giftCard1, {
      location_id: null,
      request_id: requestId,
      type: 'balance_added',
      amount: 1,
    }).expect(201);

    const found = await request(BASE_URL)
      .get(`${eventsUrl(TEST_IDS.giftCard1)}?request_id=${requestId}`)
      .set(auth)
      .expect(200);
    expect(found.body.id).toBe(created.body.id);

    await request(BASE_URL)
      .get(`${eventsUrl(TEST_IDS.giftCard1)}?request_id=${crypto.randomUUID()}`)
      .set(auth)
      .expect(404);
  });

  describe('auth and ownership', () => {
    test('GET and POST return 401 without a token', async () => {
      await request(BASE_URL).get(eventsUrl(TEST_IDS.giftCard1)).expect(401);
      await request(BASE_URL)
        .post(eventsUrl(TEST_IDS.giftCard1))
        .send({
          request_id: crypto.randomUUID(),
          type: 'balance_added',
          amount: 1,
          location_id: null,
        })
        .expect(401);
    });

    test('POST ignores user_id in the body and uses the token user', async () => {
      const res = await createEvent(TEST_IDS.giftCard1, {
        user_id: TEST_IDS.userNonExistent,
        location_id: null,
        request_id: crypto.randomUUID(),
        type: 'balance_added',
        amount: 1,
      }).expect(201);
      expect(res.body.user_id).toBe(TEST_IDS.user1);
    });

    test("POST returns 404 for another user's card, same as a missing one, and writes nothing", async () => {
      const other = await insertOtherUsersCardWithEvent();
      const payload = { location_id: null, type: 'balance_added' as const, amount: 1 };

      const notYours = await createEvent(other.cardId, {
        ...payload,
        request_id: crypto.randomUUID(),
      }).expect(404);
      const missing = await createEvent(TEST_IDS.giftCardNonExistent, {
        ...payload,
        request_id: crypto.randomUUID(),
      }).expect(404);
      expect(notYours.body).toEqual(missing.body);

      const { rows } = await pool.query(
        'SELECT COUNT(*) FROM gift_card_events WHERE gift_card_id = $1',
        [other.cardId],
      );
      expect(Number(rows[0].count)).toBe(1);
    });

    test("POST with another user's request_id returns 400, not their event", async () => {
      const other = await insertOtherUsersCardWithEvent();

      await createEvent(TEST_IDS.giftCard1, {
        location_id: null,
        request_id: other.requestId,
        type: 'balance_added',
        amount: 1,
      }).expect(400);

      const { rows } = await pool.query(
        'SELECT COUNT(*) FROM gift_card_events WHERE request_id = $1',
        [other.requestId],
      );
      expect(Number(rows[0].count)).toBe(1);
    });

    test("GET list returns 404 for another user's card", async () => {
      const other = await insertOtherUsersCardWithEvent();
      await request(BASE_URL).get(eventsUrl(other.cardId)).set(auth).expect(404);
    });

    test("GET ?request_id returns 404 for another user's event, whichever card is in the path", async () => {
      const other = await insertOtherUsersCardWithEvent();
      for (const cardId of [other.cardId, TEST_IDS.giftCard1]) {
        await request(BASE_URL)
          .get(`${eventsUrl(cardId)}?request_id=${other.requestId}`)
          .set(auth)
          .expect(404);
      }
    });
  });
});

import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { authHeader } from '../helpers/auth';
import { insertOtherUser, insertPrivateBusiness } from '../helpers/visibility';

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

describe('businesses', () => {
  describe('authentication', () => {
    test.each(['', `/${TEST_IDS.business1}`, '/999999'])(
      'GET /api/v1/businesses%s returns 401 without a token',
      async (suffix) => {
        await request(BASE_URL).get(`/api/v1/businesses${suffix}`).expect(401);
      },
    );
  });

  test('GET /api/v1/businesses returns a list of businesses', async () => {
    const response = await request(BASE_URL).get('/api/v1/businesses').set(auth).expect(200);

    expect(response.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: TEST_IDS.business1 }),
        expect.objectContaining({ id: TEST_IDS.business2 }),
      ]),
    );
  });

  test('GET /api/v1/businesses/:id returns a business', async () => {
    const response = await request(BASE_URL)
      .get(`/api/v1/businesses/${TEST_IDS.business1}`)
      .set(auth)
      .expect(200);

    expect(response.body).toEqual(expect.objectContaining({ id: TEST_IDS.business1 }));
  });

  test('GET /api/v1/businesses/:id returns 400 for invalid ID format', async () => {
    await request(BASE_URL).get('/api/v1/businesses/999999').set(auth).expect(400);
  });

  test('GET /api/v1/businesses/:id returns 404 for business not found', async () => {
    await request(BASE_URL)
      .get(`/api/v1/businesses/${TEST_IDS.businessNonExistent}`)
      .set(auth)
      .expect(404);
  });

  test('GET /api/v1/businesses/:id returns 404 for a soft-deleted business', async () => {
    const { rows } = await pool.query(
      `INSERT INTO businesses (name, type, source, deleted, deleted_at)
      VALUES ('Gone', 'cafe', 'osm', true, now()) RETURNING id`,
    );

    await request(BASE_URL).get(`/api/v1/businesses/${rows[0].id}`).set(auth).expect(404);
  });

  test.each(['post', 'patch', 'delete'] as const)(
    '%s on businesses is not exposed (writes are not available over HTTP)',
    async (m) => {
      const url = m === 'post' ? '/api/v1/businesses' : `/api/v1/businesses/${TEST_IDS.business1}`;
      await request(BASE_URL)[m](url).set(auth).send({ name: 'x', type: 'cafe' }).expect(405);
    },
  );

  describe('visibility', () => {
    test("another user's private business is a 404 and absent from the list", async () => {
      const otherId = await insertOtherUser();
      const privateId = await insertPrivateBusiness(otherId);

      await request(BASE_URL).get(`/api/v1/businesses/${privateId}`).set(auth).expect(404);

      const list = await request(BASE_URL).get('/api/v1/businesses').set(auth).expect(200);
      expect(list.body.map((b: { id: string }) => b.id)).not.toContain(privateId);
    });

    test("the caller's own private business is visible", async () => {
      const ownId = await insertPrivateBusiness(TEST_IDS.user1, 'Mine');

      await request(BASE_URL).get(`/api/v1/businesses/${ownId}`).set(auth).expect(200);

      const list = await request(BASE_URL).get('/api/v1/businesses').set(auth).expect(200);
      expect(list.body.map((b: { id: string }) => b.id)).toContain(ownId);
    });
  });
});

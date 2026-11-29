import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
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

const paths = ['gift-cards', 'stamp-cards', 'stamp-events', 'notifications', 'preferences'];

describe('/users/:userId/* collection routes', () => {
  test.each(paths)('GET /users/:userId/%s returns 401 without a token', async (p) => {
    await request(BASE_URL).get(`/api/v1/users/${TEST_IDS.user1}/${p}`).expect(401);
  });

  test.each(paths)('GET /users/:userId/%s returns 403 for a made-up user id', async (p) => {
    await request(BASE_URL)
      .get(`/api/v1/users/${TEST_IDS.userNonExistent}/${p}`)
      .set(auth)
      .expect(403);
  });

  test.each(paths)('GET /users/:userId/%s returns 200 for the token user', async (p) => {
    await request(BASE_URL).get(`/api/v1/users/${TEST_IDS.user1}/${p}`).set(auth).expect(200);
  });

  test('a real other user and a made-up id get the same 403 (no existence leak)', async () => {
    const { rows } = await pool.query(
      `INSERT INTO users (email, timezone) VALUES ('scoped-other@example.com', 'UTC') RETURNING id`,
    );
    const otherId = rows[0].id;

    const real = await request(BASE_URL)
      .get(`/api/v1/users/${otherId}/gift-cards`)
      .set(auth)
      .expect(403);
    const fake = await request(BASE_URL)
      .get(`/api/v1/users/${TEST_IDS.userNonExistent}/gift-cards`)
      .set(auth)
      .expect(403);

    expect(real.body).toEqual(fake.body);
  });

  test('PATCH /users/:userId/preferences returns 401 without a token and 403 for another user', async () => {
    await request(BASE_URL)
      .patch(`/api/v1/users/${TEST_IDS.user1}/preferences`)
      .send({ notifications_enabled: false })
      .expect(401);

    await request(BASE_URL)
      .patch(`/api/v1/users/${TEST_IDS.userNonExistent}/preferences`)
      .set(auth)
      .send({ notifications_enabled: false })
      .expect(403);
  });
});

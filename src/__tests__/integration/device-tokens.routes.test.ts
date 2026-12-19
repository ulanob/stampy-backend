import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { authHeader } from '../helpers/auth';
import { insertOtherUser } from '../helpers/visibility';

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

const collectionPath = (userId: string) => `/api/v1/users/${userId}/device-tokens`;
const itemPath = (userId: string, tokenId: string) => `${collectionPath(userId)}/${tokenId}`;

function register(payload: object, userId: string = TEST_IDS.user1) {
  return request(BASE_URL).post(collectionPath(userId)).set(auth).send(payload);
}

async function insertToken(userId: string) {
  const { rows } = await pool.query(
    `INSERT INTO device_tokens (user_id, platform, token)
     VALUES ($1, 'ios', $2) RETURNING id, token`,
    [userId, `tok-${crypto.randomUUID()}`],
  );
  return rows[0] as { id: string; token: string };
}

async function findToken(id: string) {
  const { rows } = await pool.query('SELECT user_id FROM device_tokens WHERE id = $1', [id]);
  return rows[0] as { user_id: string } | undefined;
}

describe('POST /users/:userId/device-tokens', () => {
  test('registers a token', async () => {
    const token = `tok-${crypto.randomUUID()}`;

    const response = await register({ platform: 'ios', token }).expect(200);

    expect(response.body).toEqual(
      expect.objectContaining({ user_id: TEST_IDS.user1, platform: 'ios', token }),
    );
    expect(response.body.id).toBeDefined();
  });

  test('is idempotent: same token returns the same row', async () => {
    const token = `tok-${crypto.randomUUID()}`;

    const first = await register({ platform: 'android', token }).expect(200);
    const second = await register({ platform: 'android', token }).expect(200);

    expect(second.body.id).toBe(first.body.id);
  });

  test('reassigns a token another user registered (shared phone)', async () => {
    const otherUserId = await insertOtherUser();
    const { id, token } = await insertToken(otherUserId);

    const response = await register({ platform: 'ios', token }).expect(200);

    expect(response.body.id).toBe(id);
    expect((await findToken(id))?.user_id).toBe(TEST_IDS.user1);
  });

  test('returns 401 without a token', async () => {
    await request(BASE_URL)
      .post(collectionPath(TEST_IDS.user1))
      .send({ platform: 'ios', token: 'abc' })
      .expect(401);
  });

  test('returns 400 for an invalid user id', async () => {
    await register({ platform: 'ios', token: 'abc' }, 'not-a-uuid').expect(400);
  });

  test('returns 403 when registering for a different user', async () => {
    await register({ platform: 'ios', token: 'abc' }, TEST_IDS.userNonExistent).expect(403);
  });

  test.each([
    ['missing platform', { token: 'abc' }],
    ['unknown platform', { platform: 'web', token: 'abc' }],
    ['missing token', { platform: 'ios' }],
    ['empty token', { platform: 'ios', token: '   ' }],
    ['non-string token', { platform: 'ios', token: 12345 }],
  ])('returns 400 for %s', async (_label, payload) => {
    const response = await register(payload).expect(400);
    expect(response.body.error).toBeDefined();
  });
});

describe('DELETE /users/:userId/device-tokens/:tokenId', () => {
  test('deletes the user’s own token', async () => {
    const { id } = await insertToken(TEST_IDS.user1);

    await request(BASE_URL).delete(itemPath(TEST_IDS.user1, id)).set(auth).expect(204);

    expect(await findToken(id)).toBeUndefined();
  });

  test('returns 401 without a token', async () => {
    const { id } = await insertToken(TEST_IDS.user1);

    await request(BASE_URL).delete(itemPath(TEST_IDS.user1, id)).expect(401);

    expect(await findToken(id)).toBeDefined();
  });

  test('returns 400 for an invalid token id', async () => {
    await request(BASE_URL).delete(itemPath(TEST_IDS.user1, 'not-a-uuid')).set(auth).expect(400);
  });

  test('returns 403 when the path user is someone else', async () => {
    const otherUserId = await insertOtherUser();
    const { id } = await insertToken(otherUserId);

    await request(BASE_URL).delete(itemPath(otherUserId, id)).set(auth).expect(403);

    expect(await findToken(id)).toBeDefined();
  });

  test("returns 404 for another user's token, same as a missing one, and leaves it untouched", async () => {
    const otherUserId = await insertOtherUser();
    const { id } = await insertToken(otherUserId);

    const notYours = await request(BASE_URL)
      .delete(itemPath(TEST_IDS.user1, id))
      .set(auth)
      .expect(404);
    const missing = await request(BASE_URL)
      .delete(itemPath(TEST_IDS.user1, crypto.randomUUID()))
      .set(auth)
      .expect(404);

    expect(notYours.body).toEqual(missing.body);
    expect((await findToken(id))?.user_id).toBe(otherUserId);
  });
});

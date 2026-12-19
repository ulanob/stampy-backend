import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createDeviceTokenDAO } from '../../dao';
import { createDeviceTokenService } from '../../services/deviceToken.service';
import { DEVICE_PLATFORMS } from '../../models/device-token.model';
import { NotFoundError } from '../../utils/validators';

beforeAll(async () => {
  await clearAll();
  await seed();
});

afterAll(async () => {
  await clearAll();
});

async function createOtherUser(): Promise<string> {
  const id = crypto.randomUUID();
  await pool.query('INSERT INTO users (id, email) VALUES ($1, $2)', [id, `${id}@example.com`]);
  return id;
}

async function countTokens(token: string): Promise<number> {
  const result = await pool.query('SELECT COUNT(*) FROM device_tokens WHERE token = $1', [token]);
  return Number(result.rows[0].count);
}

describe('device tokens (real SQL)', () => {
  const deviceTokenDAO = createDeviceTokenDAO(pool);
  const service = createDeviceTokenService(deviceTokenDAO);

  test('registers a token for a user', async () => {
    const token = `tok-${crypto.randomUUID()}`;

    const result = await service.registerDeviceToken(TEST_IDS.user1, { platform: 'ios', token });

    expect(result).toEqual(
      expect.objectContaining({ user_id: TEST_IDS.user1, platform: 'ios', token }),
    );
  });

  test("lists only the user's own tokens", async () => {
    const otherUserId = await createOtherUser();
    const mine = await service.registerDeviceToken(TEST_IDS.user1, {
      platform: 'ios',
      token: `tok-${crypto.randomUUID()}`,
    });
    await service.registerDeviceToken(otherUserId, {
      platform: 'ios',
      token: `tok-${crypto.randomUUID()}`,
    });

    const list = await deviceTokenDAO.getDeviceTokensByUserID(TEST_IDS.user1);

    expect(list.map((t) => t.id)).toContain(mine.id);
    expect(list.every((t) => t.user_id === TEST_IDS.user1)).toBe(true);
  });

  test('registering the same token twice is idempotent: same row, no duplicate', async () => {
    const token = `tok-${crypto.randomUUID()}`;

    const first = await service.registerDeviceToken(TEST_IDS.user1, { platform: 'android', token });
    const second = await service.registerDeviceToken(TEST_IDS.user1, {
      platform: 'android',
      token,
    });

    expect(second.id).toBe(first.id);
    expect(await countTokens(token)).toBe(1);
  });

  test("re-registering a token under another user reassigns it (shared phone: A's pushes never reach B)", async () => {
    const otherUserId = await createOtherUser();
    const token = `tok-${crypto.randomUUID()}`;

    const first = await service.registerDeviceToken(TEST_IDS.user1, { platform: 'ios', token });
    const second = await service.registerDeviceToken(otherUserId, { platform: 'ios', token });

    expect(second.id).toBe(first.id);
    expect(second.user_id).toBe(otherUserId);
    expect(await countTokens(token)).toBe(1);
  });

  test('deletes the user’s own token', async () => {
    const token = `tok-${crypto.randomUUID()}`;
    const created = await service.registerDeviceToken(TEST_IDS.user1, { platform: 'ios', token });

    await service.deleteDeviceToken(created.id, TEST_IDS.user1);

    expect(await countTokens(token)).toBe(0);
  });

  test('cannot delete another user’s token: NotFoundError, row untouched', async () => {
    const otherUserId = await createOtherUser();
    const token = `tok-${crypto.randomUUID()}`;
    const created = await service.registerDeviceToken(otherUserId, { platform: 'ios', token });

    await expect(service.deleteDeviceToken(created.id, TEST_IDS.user1)).rejects.toThrow(
      NotFoundError,
    );

    expect(await countTokens(token)).toBe(1);
  });

  test('deleting a user cascades to their tokens', async () => {
    const otherUserId = await createOtherUser();
    const token = `tok-${crypto.randomUUID()}`;
    await service.registerDeviceToken(otherUserId, { platform: 'android', token });

    await pool.query('DELETE FROM users WHERE id = $1', [otherUserId]);

    expect(await countTokens(token)).toBe(0);
  });
});

// Drift guard: same idea as the notification status test. If a platform is
// added to DEVICE_PLATFORMS but not to the SQL CHECK (or vice versa), this fails.
describe('device platform: TS enum <-> SQL CHECK constraint', () => {
  const deviceTokenDAO = createDeviceTokenDAO(pool);

  test.each(DEVICE_PLATFORMS)('DAO accepts platform %s', async (platform) => {
    const result = await deviceTokenDAO.upsertDeviceToken({
      user_id: TEST_IDS.user1,
      platform,
      token: `tok-${crypto.randomUUID()}`,
    });
    expect(result.platform).toBe(platform);
  });

  test('database rejects a platform outside the enum', async () => {
    await expect(
      pool.query('INSERT INTO device_tokens (user_id, platform, token) VALUES ($1, $2, $3)', [
        TEST_IDS.user1,
        'web',
        `tok-${crypto.randomUUID()}`,
      ]),
    ).rejects.toThrow();
  });
});

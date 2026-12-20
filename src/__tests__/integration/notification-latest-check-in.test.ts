import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createNotificationDAO } from '../../dao';
import { insertOtherUser } from '../helpers/visibility';

beforeAll(async () => {
  await clearAll();
  await seed();
});

afterAll(async () => {
  await clearAll();
});

beforeEach(async () => {
  await pool.query(
    `DELETE FROM notifications WHERE type <> 'stamp_reminder' AND type <> 'gift_card_expiry'`,
  );
});

const dao = createNotificationDAO(pool);

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

async function insert(opts: {
  userId?: string;
  locationId?: string;
  type?: string;
  status?: string;
  createdAt: Date;
}) {
  await pool.query(
    `INSERT INTO notifications (user_id, location_id, type, status, created_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      opts.userId ?? TEST_IDS.user1,
      opts.locationId ?? TEST_IDS.location1,
      opts.type ?? 'check_in',
      opts.status ?? 'pending',
      opts.createdAt,
    ],
  );
}

describe('notificationDAO.getLatestCheckInCreatedAt (real SQL)', () => {
  test('returns null when there is no check-in notification', async () => {
    expect(
      await dao.getLatestCheckInCreatedAt(TEST_IDS.user1, TEST_IDS.location1, pool),
    ).toBeNull();
  });

  test('returns the newest created_at whatever the status', async () => {
    await insert({ status: 'sent', createdAt: minutesAgo(10) });
    const newest = minutesAgo(2);
    await insert({ status: 'failed', createdAt: newest });

    const result = await dao.getLatestCheckInCreatedAt(TEST_IDS.user1, TEST_IDS.location1, pool);

    expect(result?.getTime()).toBe(newest.getTime());
  });

  test('ignores other locations, other users and other notification types', async () => {
    const otherUserId = await insertOtherUser();
    await insert({ locationId: TEST_IDS.location2, createdAt: minutesAgo(1) });
    await insert({ userId: otherUserId, createdAt: minutesAgo(1) });
    await insert({ type: 'stamp_reminder', createdAt: minutesAgo(1) });

    expect(
      await dao.getLatestCheckInCreatedAt(TEST_IDS.user1, TEST_IDS.location1, pool),
    ).toBeNull();
  });
});

import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createNotificationDAO } from '../../dao';
import { NOTIFICATION_STATUSES, NotificationStatus } from '../../models/notification.model';

beforeAll(async () => {
  await clearAll();
  await seed();
});

afterAll(async () => {
  await clearAll();
});

const dao = createNotificationDAO(pool);

const mark = {
  sent: (id: string) => dao.markNotificationSent(id),
  failed: (id: string) => dao.markNotificationFailed(id),
  read: (id: string) => dao.markNotificationRead(id),
} as const;

// Written out by hand on purpose: an independent statement of the rules,
// so a wrong NOTIFICATION_TRANSITIONS table can't agree with itself.
const LEGAL_MOVES = new Set([
  'pending>sent',
  'pending>failed',
  'pending>read',
  'sent>read',
  'failed>read',
]);

async function insertWithStatus(status: NotificationStatus): Promise<string> {
  const { rows } = await pool.query(
    `INSERT INTO notifications (user_id, type, status) VALUES ($1, 'check_in', $2) RETURNING id`,
    [TEST_IDS.user1, status],
  );
  return rows[0].id as string;
}

async function dbRow(id: string) {
  const { rows } = await pool.query('SELECT status, sent_at FROM notifications WHERE id = $1', [
    id,
  ]);
  return rows[0] as { status: NotificationStatus; sent_at: Date | null };
}

describe('notification status transitions (real SQL)', () => {
  const targets = ['sent', 'failed', 'read'] as const;
  const cases = NOTIFICATION_STATUSES.flatMap((from) =>
    targets.map((to) => [from, to, LEGAL_MOVES.has(`${from}>${to}`)] as const),
  );

  test.each(cases)('%s -> %s applies: %s', async (from, to, applies) => {
    const id = await insertWithStatus(from);

    const result = await mark[to](id);

    if (applies) {
      expect(result?.status).toBe(to);
      expect((await dbRow(id)).status).toBe(to);
    } else {
      expect(result).toBeNull();
      expect((await dbRow(id)).status).toBe(from);
    }
  });

  test('sent sets sent_at; failed and read leave it null', async () => {
    const sent = await mark.sent(await insertWithStatus('pending'));
    const failed = await mark.failed(await insertWithStatus('pending'));
    const read = await mark.read(await insertWithStatus('pending'));

    expect(sent?.sent_at).toBeInstanceOf(Date);
    expect(failed?.sent_at).toBeNull();
    expect(read?.sent_at).toBeNull();
  });

  test('returns null for a notification that does not exist', async () => {
    expect(await mark.sent(crypto.randomUUID())).toBeNull();
  });

  test('two concurrent sends on one pending row: exactly one wins', async () => {
    const id = await insertWithStatus('pending');

    const results = await Promise.all([mark.sent(id), mark.sent(id)]);

    expect(results.filter((r) => r !== null)).toHaveLength(1);
    expect((await dbRow(id)).status).toBe('sent');
  });

  test('a late dispatch cannot overwrite read (user read it in-app first)', async () => {
    const id = await insertWithStatus('pending');

    await mark.read(id);
    const lateSent = await mark.sent(id);
    const lateFailed = await mark.failed(id);

    expect(lateSent).toBeNull();
    expect(lateFailed).toBeNull();
    const row = await dbRow(id);
    expect(row.status).toBe('read');
    expect(row.sent_at).toBeNull();
  });
});

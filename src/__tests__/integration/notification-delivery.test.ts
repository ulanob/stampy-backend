import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createDeviceTokenDAO, createNotificationDAO } from '../../dao';
import { createNotificationDeliveryService } from '../../services/notificationDelivery.service';
import { createFakePushSender } from '../helpers/fakePushSender';

beforeAll(async () => {
  await clearAll();
  await seed();
});

afterAll(async () => {
  await clearAll();
});

beforeEach(async () => {
  await pool.query('DELETE FROM device_tokens WHERE user_id = $1', [TEST_IDS.user1]);
});

const notificationDAO = createNotificationDAO(pool);
const deviceTokenDAO = createDeviceTokenDAO(pool);

async function addDevice(token: string, platform: 'ios' | 'android' = 'ios') {
  await pool.query('INSERT INTO device_tokens (user_id, platform, token) VALUES ($1, $2, $3)', [
    TEST_IDS.user1,
    platform,
    token,
  ]);
}

async function insertPending() {
  const { rows } = await pool.query(
    `INSERT INTO notifications (user_id, type, subject, body)
     VALUES ($1, 'check_in', 'Hello', 'World') RETURNING id`,
    [TEST_IDS.user1],
  );
  return (await notificationDAO.getNotificationByID(rows[0].id))!;
}

async function dbRow(id: string) {
  const { rows } = await pool.query('SELECT status, sent_at FROM notifications WHERE id = $1', [
    id,
  ]);
  return rows[0] as { status: string; sent_at: Date | null };
}

async function tokensInDb() {
  const { rows } = await pool.query('SELECT token FROM device_tokens WHERE user_id = $1', [
    TEST_IDS.user1,
  ]);
  return rows.map((r) => r.token as string);
}

describe('notification delivery (real SQL, fake sender)', () => {
  test('marks the notification sent and stamps sent_at after a successful push', async () => {
    await addDevice('tok-a');
    const notification = await insertPending();
    const sender = createFakePushSender();
    const service = createNotificationDeliveryService(notificationDAO, deviceTokenDAO, sender);

    const outcome = await service.deliver(notification);

    expect(outcome.result).toBe('sent');
    const row = await dbRow(notification.id);
    expect(row.status).toBe('sent');
    expect(row.sent_at).toBeInstanceOf(Date);
    expect(sender.calls).toHaveLength(1);
  });

  test('marks the notification failed when the user has no devices', async () => {
    const notification = await insertPending();
    const sender = createFakePushSender();
    const service = createNotificationDeliveryService(notificationDAO, deviceTokenDAO, sender);

    const outcome = await service.deliver(notification);

    expect(outcome.result).toBe('failed');
    expect(sender.calls).toHaveLength(0);
    const row = await dbRow(notification.id);
    expect(row.status).toBe('failed');
    expect(row.sent_at).toBeNull();
  });

  test('prunes an invalid token from the database and still sends via the other device', async () => {
    await addDevice('tok-dead');
    await addDevice('tok-live', 'android');
    const notification = await insertPending();
    const sender = createFakePushSender({ 'tok-dead': { ok: false, reason: 'invalid_token' } });
    const service = createNotificationDeliveryService(notificationDAO, deviceTokenDAO, sender);

    const outcome = await service.deliver(notification);

    expect(outcome.result).toBe('sent');
    expect(await tokensInDb()).toEqual(['tok-live']);
  });

  test('a late dispatch cannot overwrite read (user read it in-app mid-send)', async () => {
    await addDevice('tok-a');
    const snapshot = await insertPending(); // what check-in would hand to deliver()
    await notificationDAO.markNotificationRead(snapshot.id);
    const service = createNotificationDeliveryService(
      notificationDAO,
      deviceTokenDAO,
      createFakePushSender(),
    );

    const outcome = await service.deliver(snapshot);

    expect(outcome.result).toBe('skipped');
    expect(outcome.notification.status).toBe('read');
    const row = await dbRow(snapshot.id);
    expect(row.status).toBe('read');
    expect(row.sent_at).toBeNull();
  });
});

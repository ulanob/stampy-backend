import pool from '../../lib/db';
import { createDeviceTokenDAO, createNotificationDAO } from '../../dao';
import { createNotificationDeliveryService } from '../../services/notificationDelivery.service';
import type { PushSender } from '../../services/push-sender';
import { createFakePushSender } from './fakePushSender';

export function buildDeliveryService(sender: PushSender = createFakePushSender()) {
  return createNotificationDeliveryService(
    createNotificationDAO(pool),
    createDeviceTokenDAO(pool),
    sender,
  );
}

// Replaces ALL of the user's devices with exactly these tokens (none = no devices).
export async function setDevices(userId: string, tokens: string[]) {
  await pool.query('DELETE FROM device_tokens WHERE user_id = $1', [userId]);
  for (const token of tokens) {
    await pool.query(
      `INSERT INTO device_tokens (user_id, platform, token) VALUES ($1, 'ios', $2)`,
      [userId, token],
    );
  }
}

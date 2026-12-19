import { DeviceTokenDAO, NotificationDAO } from '../dao';
import { DeviceToken } from '../models/device-token.model';
import { Notification } from '../models/notification.model';
import type { PushMessage, PushResult, PushSender } from './push-sender';

// sent    = at least one device accepted it
// failed  = no devices, or every device failed
// skipped = the notification had already left `pending` (e.g. read in-app), so nothing changed
export type DeliveryOutcome = {
  result: 'sent' | 'failed' | 'skipped';
  notification: Notification;
};

export type NotificationDeliveryService = {
  deliver(notification: Notification): Promise<DeliveryOutcome>;
};

export function createNotificationDeliveryService(
  notificationDAO: NotificationDAO,
  deviceTokenDAO: DeviceTokenDAO,
  pushSender: PushSender,
): NotificationDeliveryService {
  async function sendToDevice(device: DeviceToken, message: PushMessage): Promise<PushResult> {
    try {
      return await pushSender.send({ platform: device.platform, token: device.token }, message);
    } catch (err) {
      // A sender that throws is treated like an outage, never as a crash
      return {
        ok: false,
        reason: 'unavailable',
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async function pruneDevice(device: DeviceToken): Promise<void> {
    try {
      await deviceTokenDAO.deleteDeviceTokenByID(device.id, device.user_id);
    } catch (err) {
      console.error('push: could not prune invalid device token', err);
    }
  }

  async function settle(
    notification: Notification,
    outcome: 'sent' | 'failed',
  ): Promise<DeliveryOutcome> {
    const updated =
      outcome === 'sent'
        ? await notificationDAO.markNotificationSent(notification.id)
        : await notificationDAO.markNotificationFailed(notification.id);
    if (updated) return { result: outcome, notification: updated };

    // The guard refused: the row left `pending` meanwhile (e.g. read in-app).
    // Report what is there now.
    const current = await notificationDAO.getNotificationByID(notification.id);
    return { result: 'skipped', notification: current ?? notification };
  }

  return {
    async deliver(notification) {
      if (notification.status !== 'pending') return { result: 'skipped', notification };

      const devices = await deviceTokenDAO.getDeviceTokensByUserID(notification.user_id);
      if (devices.length === 0) return settle(notification, 'failed');

      const message: PushMessage = {
        title: notification.subject ?? 'Stampy',
        body: notification.body ?? '',
        data: { notification_id: notification.id },
      };

      const results = await Promise.all(devices.map((device) => sendToDevice(device, message)));

      const dead = devices.filter((_, i) => {
        const r = results[i];
        return !r.ok && r.reason === 'invalid_token';
      });
      await Promise.all(dead.map(pruneDevice));

      const anyAccepted = results.some((r) => r.ok);
      if (!anyAccepted) {
        console.error('push: every send failed', { notification_id: notification.id, results });
      }

      return settle(notification, anyAccepted ? 'sent' : 'failed');
    },
  };
}

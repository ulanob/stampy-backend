import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createNotificationDeliveryService } from '../../services/notificationDelivery.service';
import type { DeviceTokenDAO, NotificationDAO } from '../../dao';
import type { Notification } from '../../models/notification.model';
import type { DeviceToken } from '../../models/device-token.model';
import type { PushResult } from '../../services/push-sender';
import { createFakePushSender } from '../helpers/fakePushSender';

describe('notificationDeliveryService.deliver', () => {
  const userId = 'a1b2c3d4-0000-0000-0000-000000000005';
  const now = new Date();

  const pending: Notification = {
    id: 'a1b2c3d4-0000-0000-0000-000000000011',
    user_id: userId,
    stamp_card_id: null,
    gift_card_id: null,
    location_id: null,
    type: 'check_in',
    status: 'pending',
    sent_at: null,
    subject: 'Hello',
    body: 'World',
    created_at: now,
    updated_at: now,
  };
  const sentRow: Notification = { ...pending, status: 'sent', sent_at: now };
  const failedRow: Notification = { ...pending, status: 'failed' };

  const ios: DeviceToken = {
    id: 'a1b2c3d4-0000-0000-0000-000000000021',
    user_id: userId,
    platform: 'ios',
    token: 'tok-ios',
    created_at: now,
    updated_at: now,
  };
  const android: DeviceToken = {
    ...ios,
    id: 'a1b2c3d4-0000-0000-0000-000000000022',
    platform: 'android',
    token: 'tok-android',
  };

  let notificationDAO: NotificationDAO;
  let deviceTokenDAO: DeviceTokenDAO;

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    notificationDAO = {
      markNotificationSent: vi.fn().mockResolvedValue(sentRow),
      markNotificationFailed: vi.fn().mockResolvedValue(failedRow),
      getNotificationByID: vi.fn().mockResolvedValue(pending),
    } as unknown as NotificationDAO;

    deviceTokenDAO = {
      getDeviceTokensByUserID: vi.fn(),
      deleteDeviceTokenByID: vi.fn().mockResolvedValue(true),
    } as unknown as DeviceTokenDAO;
  });

  function setup(devices: DeviceToken[], byToken: Record<string, PushResult | Error> = {}) {
    (deviceTokenDAO.getDeviceTokensByUserID as any).mockResolvedValue(devices);
    const sender = createFakePushSender(byToken);
    const service = createNotificationDeliveryService(notificationDAO, deviceTokenDAO, sender);
    return { sender, service };
  }

  it('pushes the notification to every device and marks it sent', async () => {
    const { sender, service } = setup([ios, android]);

    const outcome = await service.deliver(pending);

    expect(outcome).toEqual({ result: 'sent', notification: sentRow });
    expect(sender.calls.map((c) => c.target)).toEqual([
      { platform: 'ios', token: 'tok-ios' },
      { platform: 'android', token: 'tok-android' },
    ]);
    expect(sender.calls[0].message).toEqual({
      title: 'Hello',
      body: 'World',
      data: { notification_id: pending.id },
    });
    expect(notificationDAO.markNotificationSent).toHaveBeenCalledWith(pending.id);
    expect(notificationDAO.markNotificationFailed).not.toHaveBeenCalled();
  });

  it('counts as sent when one device accepts, and prunes the dead token', async () => {
    const { service } = setup([ios, android], {
      'tok-ios': { ok: false, reason: 'invalid_token' },
    });

    const outcome = await service.deliver(pending);

    expect(outcome.result).toBe('sent');
    expect(deviceTokenDAO.deleteDeviceTokenByID).toHaveBeenCalledTimes(1);
    expect(deviceTokenDAO.deleteDeviceTokenByID).toHaveBeenCalledWith(ios.id, userId);
  });

  it('fails when every device fails, and keeps tokens that only hit a transient error', async () => {
    const { service } = setup([ios, android], {
      'tok-ios': { ok: false, reason: 'unavailable' },
      'tok-android': { ok: false, reason: 'unavailable' },
    });

    const outcome = await service.deliver(pending);

    expect(outcome).toEqual({ result: 'failed', notification: failedRow });
    expect(deviceTokenDAO.deleteDeviceTokenByID).not.toHaveBeenCalled();
  });

  it('fails without calling the sender when the user has no devices', async () => {
    const { sender, service } = setup([]);

    const outcome = await service.deliver(pending);

    expect(outcome).toEqual({ result: 'failed', notification: failedRow });
    expect(sender.calls).toHaveLength(0);
  });

  it('treats a sender that throws as a failed send instead of rethrowing', async () => {
    const { service } = setup([ios], { 'tok-ios': new Error('boom') });

    await expect(service.deliver(pending)).resolves.toEqual({
      result: 'failed',
      notification: failedRow,
    });
  });

  it('skips a notification that is no longer pending, touching nothing', async () => {
    const { sender, service } = setup([ios]);
    const read = { ...pending, status: 'read' as const };

    const outcome = await service.deliver(read);

    expect(outcome).toEqual({ result: 'skipped', notification: read });
    expect(sender.calls).toHaveLength(0);
    expect(deviceTokenDAO.getDeviceTokensByUserID).not.toHaveBeenCalled();
    expect(notificationDAO.markNotificationSent).not.toHaveBeenCalled();
  });

  it('reports skipped with the current row when the guard refuses the move (read mid-send)', async () => {
    const readRow = { ...pending, status: 'read' as const };
    (notificationDAO.markNotificationSent as any).mockResolvedValue(null);
    (notificationDAO.getNotificationByID as any).mockResolvedValue(readRow);
    const { service } = setup([ios]);

    await expect(service.deliver(pending)).resolves.toEqual({
      result: 'skipped',
      notification: readRow,
    });
  });

  it('falls back to a default title and an empty body when the notification has none', async () => {
    const { sender, service } = setup([ios]);

    await service.deliver({ ...pending, subject: null, body: null });

    expect(sender.calls[0].message).toEqual({
      title: 'Stampy',
      body: '',
      data: { notification_id: pending.id },
    });
  });
});

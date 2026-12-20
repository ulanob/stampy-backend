import { describe, it, expect, vi } from 'vitest';
import { createLogPushSender } from '../../services/push-sender';

describe('createLogPushSender', () => {
  const target = { platform: 'ios' as const, token: 'secret-device-token' };
  const message = {
    title: 'Hello',
    body: 'You have a gift card at Blue Bottle',
    data: { notification_id: 'n-1' },
  };

  it('accepts every message', async () => {
    const sender = createLogPushSender(() => {});
    await expect(sender.send(target, message)).resolves.toEqual({ ok: true });
  });

  it('logs the notification id and platform, but not the token or the message text', async () => {
    const log = vi.fn();
    await createLogPushSender(log).send(target, message);

    const line = log.mock.calls[0][0] as string;
    expect(line).toContain('n-1');
    expect(line).toContain('ios');
    expect(line).not.toContain('secret-device-token');
    expect(line).not.toContain('Blue Bottle');
  });
});

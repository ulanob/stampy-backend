import type { PushSender } from './types';

/**
 * Dev/test sender: accepts every message and delivers nothing. Logs ids only,
 * never the device token or the message text.
 */
export function createLogPushSender(log: (line: string) => void = console.log): PushSender {
  return {
    async send(target, message) {
      log(
        `push (log-only): notification=${message.data.notification_id} platform=${target.platform}`,
      );
      return { ok: true };
    },
  };
}

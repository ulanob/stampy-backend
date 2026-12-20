import type { DevicePlatform } from '../../models/device-token.model';

export type PushTarget = { platform: DevicePlatform; token: string };

export type PushMessage = {
  title: string;
  body: string;
  data: { notification_id: string };
};

// Expected failures are results, not exceptions. `invalid_token` means the
// device is gone for good (prune it); `unavailable` is anything else, such as
// an outage or throttling, and says nothing about the token.
export type PushResult =
  { ok: true } | { ok: false; reason: 'invalid_token' | 'unavailable'; detail?: string };

export interface PushSender {
  send(target: PushTarget, message: PushMessage): Promise<PushResult>;
}

import type { PushMessage, PushResult, PushSender, PushTarget } from '../../services/push-sender';

export interface FakePushSender extends PushSender {
  readonly calls: { target: PushTarget; message: PushMessage }[];
}

/**
 * In-memory PushSender for tests. Succeeds by default; `byToken` scripts a
 * result (or a thrown Error) for one device token. Records every call, so a
 * test can assert what was or wasn't sent.
 */
export function createFakePushSender(
  byToken: Record<string, PushResult | Error> = {},
): FakePushSender {
  const calls: FakePushSender['calls'] = [];

  return {
    calls,
    async send(target, message) {
      calls.push({ target, message });
      const scripted = byToken[target.token];
      if (scripted instanceof Error) throw scripted;
      return scripted ?? { ok: true };
    },
  };
}

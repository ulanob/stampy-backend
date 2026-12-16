import { LocationSourceUnavailableError } from '../../utils/validators';

export interface RateLimiter {
  wait(): Promise<void>;
}

export interface RateLimiterOptions {
  minGapMs?: number; // spacing between requests (policy: at most 1/s, so 1100 leaves margin)
  maxWaitMs?: number; // refuse instead of queueing a caller longer than this
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Spaces requests at least `minGapMs` apart across every caller in this
 * process. Each caller reserves the next free slot synchronously, so
 * concurrent callers get distinct slots without a queue. A caller whose slot
 * would be too far away is refused, so a burst can't pile up held connections.
 */
export function createRateLimiter(options: RateLimiterOptions = {}): RateLimiter {
  const {
    minGapMs = 1100,
    maxWaitMs = 5000,
    now = Date.now,
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  } = options;

  let nextSlot = 0;

  return {
    async wait() {
      const current = now();
      const startAt = Math.max(current, nextSlot);
      const delay = startAt - current;

      if (delay > maxWaitMs) {
        throw new LocationSourceUnavailableError('Location search is busy, try again shortly');
      }

      nextSlot = startAt + minGapMs;
      if (delay > 0) await sleep(delay);
    },
  };
}

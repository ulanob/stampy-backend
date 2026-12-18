import { describe, it, expect } from 'vitest';
import { createRateLimiter } from '../../../services/location-source';
import { LocationSourceUnavailableError } from '../../../utils/validators';

// A fake clock: `sleep` records the requested delay and does not advance time,
// so a test moves the clock itself.
function setup(options: { minGapMs?: number; maxWaitMs?: number } = {}) {
  const clock = { t: 0 };
  const sleeps: number[] = [];
  const limiter = createRateLimiter({
    minGapMs: 1000,
    ...options,
    now: () => clock.t,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { clock, sleeps, limiter };
}

describe('createRateLimiter', () => {
  it('lets the first request through without waiting', async () => {
    const { limiter, sleeps } = setup();
    await limiter.wait();
    expect(sleeps).toEqual([]);
  });

  it('makes a second immediate request wait out the gap', async () => {
    const { limiter, sleeps } = setup();
    await limiter.wait();
    await limiter.wait();
    expect(sleeps).toEqual([1000]);
  });

  it('gives concurrent callers distinct, evenly spaced slots', async () => {
    const { limiter, sleeps } = setup();
    await Promise.all([limiter.wait(), limiter.wait(), limiter.wait()]);
    expect(sleeps).toEqual([1000, 2000]);
  });

  it("doesn't wait once the gap has already passed", async () => {
    const { limiter, clock, sleeps } = setup();
    await limiter.wait();
    clock.t = 1000;
    await limiter.wait();
    expect(sleeps).toEqual([]);
  });

  it('refuses a caller whose slot is further away than maxWaitMs', async () => {
    const { limiter } = setup({ maxWaitMs: 1500 });
    await limiter.wait();
    await limiter.wait(); // slot at 1000
    await expect(limiter.wait()).rejects.toThrow(LocationSourceUnavailableError); // slot at 2000
  });

  it("doesn't use up a slot for a refused caller", async () => {
    const { limiter, clock, sleeps } = setup({ maxWaitMs: 2500 });
    await Promise.all([limiter.wait(), limiter.wait(), limiter.wait()]); // slots 0, 1000, 2000
    await expect(limiter.wait()).rejects.toThrow(); // would be 3000, refused

    sleeps.length = 0;
    clock.t = 2500;
    await limiter.wait(); // next free slot is 3000, so it waits 500 (it would be 1500 if the refusal had taken it)
    expect(sleeps).toEqual([500]);
  });
});

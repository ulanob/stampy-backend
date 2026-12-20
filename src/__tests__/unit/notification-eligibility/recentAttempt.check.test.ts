import { describe, it, expect } from 'vitest';
import {
  recentAttemptCheck,
  ATTEMPT_FLOOR_SECONDS,
} from '../../../services/notification-eligibility/checks/recentAttempt.check';
import type {
  EligibilityContext,
  NotifiableCard,
} from '../../../services/notification-eligibility/types';
import type { UserNotificationPreferences } from '../../../models/user-notification-preferences.model';

// The check reads only context.now and context.last_attempt_at
const notifiable = { type: 'gift_card', card: {} } as unknown as NotifiableCard;
const preferences = {} as UserNotificationPreferences;
const now = new Date('2026-06-15T12:00:00Z');

function run(last_attempt_at: Date | null | undefined) {
  const context: EligibilityContext = {
    now,
    location_id: 'location-1',
    timezone: 'UTC',
    last_attempt_at,
  };
  return recentAttemptCheck.check(notifiable, preferences, context);
}

const secondsFromNow = (s: number) => new Date(now.getTime() + s * 1000);

describe('recentAttemptCheck', () => {
  it.each([null, undefined])('is eligible when there was no previous attempt (%s)', (value) => {
    expect(run(value)).toEqual({ eligible: true });
  });

  it('is ineligible when the last attempt was a minute ago', () => {
    const result = run(secondsFromNow(-60));
    expect(result).toEqual({
      eligible: false,
      reason: 'recent_attempt',
      detail: expect.stringContaining('60 seconds ago'),
    });
  });

  it('is ineligible one second before the floor and eligible exactly at it', () => {
    expect(run(secondsFromNow(-(ATTEMPT_FLOOR_SECONDS - 1))).eligible).toBe(false);
    expect(run(secondsFromNow(-ATTEMPT_FLOOR_SECONDS))).toEqual({ eligible: true });
  });

  it('is ineligible when the last attempt is a couple of seconds AHEAD (clock skew / concurrent check-in)', () => {
    expect(run(secondsFromNow(2)).eligible).toBe(false);
  });

  it('is eligible when the last attempt is far from now in either direction', () => {
    expect(run(secondsFromNow(-3600))).toEqual({ eligible: true });
    expect(run(secondsFromNow(3600))).toEqual({ eligible: true });
  });
});

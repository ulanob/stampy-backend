import { EligibilityCheck } from '../types';

// A system debounce, not a user preference: at most one check-in notification per
// user per location in this window, whatever its delivery status. It keeps
// geofence flapping from producing a notification per check-in, and it doesn't
// depend on a send succeeding.
export const ATTEMPT_FLOOR_SECONDS = 300;

export const recentAttemptCheck: EligibilityCheck = {
  name: 'recentAttemptCheck',
  check(_notifiable, _preferences, context) {
    const last = context.last_attempt_at;
    if (!last) return { eligible: true };

    // Absolute difference on purpose: created_at comes from the database clock and
    // `now` from the app, so a concurrent check-in can see an attempt that is
    // "in the future" by a few ms. That still counts as recent.
    const elapsedSeconds = Math.abs(context.now.getTime() - last.getTime()) / 1000;

    if (elapsedSeconds < ATTEMPT_FLOOR_SECONDS) {
      return {
        eligible: false,
        reason: 'recent_attempt',
        detail: `A check-in notification was created here ${Math.round(elapsedSeconds)} seconds ago (floor: ${ATTEMPT_FLOOR_SECONDS}s)`,
      };
    }

    return { eligible: true };
  },
};

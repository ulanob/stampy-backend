import { Pool, PoolClient } from 'pg';
import {
  GiftCardDAO,
  LocationDAO,
  NotificationDAO,
  StampCardDAO,
  UserDAO,
  UserNotificationPreferencesDAO,
} from '../dao';
import { withTransaction } from '../lib/db';
import { Notification } from '../models/notification.model';
import { NotFoundError, validateUUID } from '../utils/validators';
import { buildCheckInMessage } from './buildCheckInMessage';
import { requireFields } from './helpers.service';
import {
  ELIGIBILITY_CHECKS,
  EligibilityContext,
  evaluateEligibility,
  NotifiableCard,
  selectRelevantCards,
} from './notification-eligibility';
import { isSameLocalDay } from './notification-eligibility/checks/utils';
import type { TimezoneService } from './timezone.service';
import type { NotificationDeliveryService } from './notificationDelivery.service';

export type RejectedCard = {
  notifiable: NotifiableCard;
  reason: string;
  detail?: string;
};

export type CheckInResult = {
  context: EligibilityContext;
  eligible: NotifiableCard[]; // passed the pipeline AND won the claim; these are in the notification
  rejected: RejectedCard[];
  notification: Notification | null; // the row after delivery: its status is the push outcome
};

export type CheckInService = {
  checkIn(location_id: string, user_id: string, now?: Date): Promise<CheckInResult>;
};

export function createCheckInService(
  locationDAO: LocationDAO,
  userDAO: UserDAO,
  stampCardDAO: StampCardDAO,
  giftCardDAO: GiftCardDAO,
  userNotificationPreferencesDAO: UserNotificationPreferencesDAO,
  notificationDAO: NotificationDAO,
  timezoneService: TimezoneService,
  notificationDeliveryService: NotificationDeliveryService,
  pool: Pool,
): CheckInService {
  function claimCard(notifiable: NotifiableCard, now: Date, client: PoolClient): Promise<boolean> {
    const { id, notification_time_sent } = notifiable.card;
    return notifiable.type === 'stamp_card'
      ? stampCardDAO.claimNotification(id, notification_time_sent, now, client)
      : giftCardDAO.claimNotification(id, notification_time_sent, now, client);
  }
  function releaseClaim(
    notifiable: NotifiableCard,
    claimedAt: Date,
    client: PoolClient,
  ): Promise<boolean> {
    // The card was read before we claimed it, so its value then is what goes back
    const { id, notification_time_sent } = notifiable.card;
    return notifiable.type === 'stamp_card'
      ? stampCardDAO.releaseNotificationClaim(id, claimedAt, notification_time_sent, client)
      : giftCardDAO.releaseNotificationClaim(id, claimedAt, notification_time_sent, client);
  }

  // A failed send shouldn't spend the user's budget: they never received anything.
  // Own transaction, same lock order as check-in (preferences row first, then cards),
  // so it can't deadlock with a concurrent check-in.
  async function refundQuota(result: CheckInResult, user_id: string): Promise<void> {
    const { now, timezone } = result.context;

    await withTransaction(pool, async (client) => {
      const preferences =
        await userNotificationPreferencesDAO.getUserNotificationPreferencesForUpdate(
          user_id,
          client,
        );

      // Only if the counter still belongs to the day we counted on: after midnight it's
      // another day's count and isn't ours to touch. last_notified_date is left alone.
      if (
        preferences?.last_notified_date &&
        isSameLocalDay(preferences.last_notified_date, now, timezone)
      ) {
        await userNotificationPreferencesDAO.recordNotificationsSent(
          user_id,
          {
            counter: Math.max(preferences.daily_notification_counter - 1, 0),
            last_notified_date: preferences.last_notified_date,
          },
          client,
        );
      }

      for (const notifiable of result.eligible) {
        await releaseClaim(notifiable, now, client);
      }
    });
  }

  // Delivery problems must never fail a check-in: the notification and the claims are
  // already committed. If deliver() throws, the outcome is unknown (the push may have
  // gone out), so the reservation is kept and the row stays as it is.
  async function deliverSafely(
    checkedIn: CheckInResult,
    notification: Notification,
    user_id: string,
  ): Promise<Notification> {
    let outcome;
    try {
      outcome = await notificationDeliveryService.deliver(notification);
    } catch (err) {
      console.error('check-in: push delivery threw', { notification_id: notification.id, err });
      return notification;
    }

    if (outcome.result === 'failed') {
      try {
        await refundQuota(checkedIn, user_id);
      } catch (err) {
        console.error('check-in: could not refund quota', {
          notification_id: notification.id,
          err,
        });
      }
    }

    return outcome.notification;
  }

  return {
    async checkIn(location_id, user_id, now = new Date()) {
      requireFields({ location_id, user_id }, ['location_id', 'user_id']);
      validateUUID(location_id);
      validateUUID(user_id);

      const user = await userDAO.getUserByID(user_id);
      if (!user) throw new NotFoundError('User not found');

      const location = await locationDAO.getLocationByID(location_id, user_id);
      if (!location) throw new NotFoundError('Location not found');

      const timezone = await timezoneService.correctUserTimezone(
        user_id,
        location.lat,
        location.lng,
      );

      const context: EligibilityContext = { now, location_id: location.id, timezone };

      const checkedIn = await withTransaction(pool, async (client) => {
        // Lock first: concurrent check-ins for this user queue here, and every
        // read below sees the state the previous check-in committed.
        const preferences =
          await userNotificationPreferencesDAO.getUserNotificationPreferencesForUpdate(
            user_id,
            client,
          );
        if (!preferences) throw new NotFoundError('User notification preferences not found');

        // Sequential on purpose: a single client runs one query at a time.
        const stampCards = await stampCardDAO.getAllStampCardsByUserID(user_id, false, client);
        const giftCards = await giftCardDAO.getAllGiftCardsByUserID(user_id, false, client);
        const relevant = selectRelevantCards(location.business_id, stampCards, giftCards);

        // The floor's input: when this user last got a check-in notification here,
        // whatever its status. Read under the preferences lock, so concurrent
        // check-ins queue up and see each other's rows.
        const last_attempt_at = await notificationDAO.getLatestCheckInCreatedAt(
          user_id,
          location.id,
          client,
        );

        const eligibilityContext: EligibilityContext = { ...context, last_attempt_at };

        const result: CheckInResult = { context, eligible: [], rejected: [], notification: null };

        for (const notifiable of relevant) {
          const evaluation = evaluateEligibility(
            notifiable,
            preferences,
            eligibilityContext,
            ELIGIBILITY_CHECKS,
          );

          if (!evaluation.eligible) {
            result.rejected.push({
              notifiable,
              reason: evaluation.reason,
              detail: evaluation.detail,
            });
            continue;
          }

          // Defense in depth: the lock should make a lost claim impossible here,
          // but the card's own cooldown invariant shouldn't depend on that.
          if (await claimCard(notifiable, now, client)) {
            result.eligible.push(notifiable);
          } else {
            result.rejected.push({
              notifiable,
              reason: 'claim_lost',
              detail: 'Card was notified by another check-in first',
            });
          }
        }

        if (result.eligible.length === 0) return result;

        const businessName = [...stampCards, ...giftCards].find(
          (card) => card.business_id === location.business_id,
        )?.business_name;
        const { subject, body } = buildCheckInMessage(result.eligible, businessName);

        // One notification per business per check-in. Card ids are set only when
        // exactly one card is included, since the row holds a single id of each type.
        const single = result.eligible.length === 1 ? result.eligible[0] : null;

        result.notification = await notificationDAO.createNotification(
          {
            user_id,
            stamp_card_id: single?.type === 'stamp_card' ? single.card.id : null,
            gift_card_id: single?.type === 'gift_card' ? single.card.id : null,
            location_id,
            type: 'check_in',
            subject,
            body,
          },
          client,
        );

        const sameLocalDay =
          preferences.last_notified_date !== null &&
          isSameLocalDay(preferences.last_notified_date, now, timezone);

        await userNotificationPreferencesDAO.recordNotificationsSent(
          user_id,
          {
            counter: (sameLocalDay ? preferences.daily_notification_counter : 0) + 1,
            last_notified_date: now,
          },
          client,
        );

        return result;
      });

      const { notification } = checkedIn;
      if (!notification) return checkedIn;

      return { ...checkedIn, notification: await deliverSafely(checkedIn, notification, user_id) };
    },
  };
}

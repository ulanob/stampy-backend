import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createCheckInService } from '../../services/checkIn.service';
import { createTimezoneService } from '../../services/timezone.service';
import {
  createLocationDAO,
  createUserDAO,
  createStampCardDAO,
  createGiftCardDAO,
  createBusinessDAO,
  createNotificationDAO,
  createUserNotificationPreferencesDAO,
} from '../../dao';
import { createFakePushSender } from '../helpers/fakePushSender';
import { buildDeliveryService, setDevices } from '../helpers/pushDelivery';
import type { NotificationDeliveryService } from '../../services/notificationDelivery.service';
import { PushSender } from '@/src/services/push-sender';
import { ATTEMPT_FLOOR_SECONDS } from '../../services/notification-eligibility/checks/recentAttempt.check';

beforeAll(async () => {
  await clearAll();
  await seed();
});

afterAll(async () => {
  await clearAll();
});

const sender = createFakePushSender();

// checkIn writes (claims, notification, counter), so reset what it touches
// to keep tests independent of order.
beforeEach(async () => {
  await pool.query(`DELETE FROM notifications WHERE type = 'check_in'`);
  await pool.query(`UPDATE stamp_cards SET notification_time_sent = NULL WHERE user_id = $1`, [
    TEST_IDS.user1,
  ]);
  await pool.query(`UPDATE gift_cards SET notification_time_sent = NULL WHERE user_id = $1`, [
    TEST_IDS.user1,
  ]);
  await pool.query(
    `UPDATE user_notification_preferences SET daily_notification_counter = 0, last_notified_date = NULL WHERE user_id = $1`,
    [TEST_IDS.user1],
  );
  sender.calls.length = 0;
  await setDevices(TEST_IDS.user1, ['tok-check-in']);
});

function emptyResultAt(location_id: string) {
  return {
    context: { now: expect.any(Date), location_id, timezone: 'UTC' },
    eligible: [],
    rejected: [],
    notification: null,
  };
}

describe('check-in service — real DAOs feeding selectRelevantCards and the eligibility pipeline', () => {
  const locationDAO = createLocationDAO(pool);
  const userDAO = createUserDAO(pool);
  const stampCardDAO = createStampCardDAO(pool);
  const giftCardDAO = createGiftCardDAO(pool);
  const businessDAO = createBusinessDAO(pool);
  const notificationDAO = createNotificationDAO(pool);
  const prefsDAO = createUserNotificationPreferencesDAO(pool);
  const timezoneService = createTimezoneService(userDAO, async () => []);
  function serviceWith(delivery: NotificationDeliveryService) {
    return createCheckInService(
      locationDAO,
      userDAO,
      stampCardDAO,
      giftCardDAO,
      prefsDAO,
      notificationDAO,
      timezoneService,
      delivery,
      pool,
    );
  }
  const service = serviceWith(buildDeliveryService(sender));

  test('returns only the cards for the checked-in business, with derived values', async () => {
    // seed: user1 has stampCard1 (business1, 1 stamp) and giftCard1 (business1, $50),
    // plus stampCard2 / giftCard2 at business2 that must not appear
    const result = await service.checkIn(TEST_IDS.location1, TEST_IDS.user1);

    expect(result.eligible).toHaveLength(2);
    expect(result.rejected).toEqual([]);

    const stamp = result.eligible.find((n) => n.type === 'stamp_card');
    const gift = result.eligible.find((n) => n.type === 'gift_card');

    expect(stamp?.card.id).toBe(TEST_IDS.stampCard1);
    expect((stamp?.card as any).stamps_acquired).toBe(1);
    expect(gift?.card.id).toBe(TEST_IDS.giftCard1);
    expect((gift?.card as any).current_balance).toBe(50);

    expect(result.context).toEqual({
      now: expect.any(Date),
      location_id: TEST_IDS.location1,
      timezone: 'UTC',
    });

    expect(result.notification).not.toBeNull();
    expect(result.notification?.body).toContain('1 stamp card with 1/10 stamps');
    expect(result.notification?.body).toContain('1 gift card with $50.00');
  });

  test('persists the claims, one notification, and the counter', async () => {
    const result = await service.checkIn(TEST_IDS.location1, TEST_IDS.user1);
    const { now } = result.context;

    // both business1 cards were claimed with the check-in's own `now`
    const stamp = await pool.query('SELECT notification_time_sent FROM stamp_cards WHERE id = $1', [
      TEST_IDS.stampCard1,
    ]);
    const gift = await pool.query('SELECT notification_time_sent FROM gift_cards WHERE id = $1', [
      TEST_IDS.giftCard1,
    ]);
    expect(stamp.rows[0].notification_time_sent.getTime()).toBe(now.getTime());
    expect(gift.rows[0].notification_time_sent.getTime()).toBe(now.getTime());

    // business2 cards were not part of this check-in
    const otherStamp = await pool.query(
      'SELECT notification_time_sent FROM stamp_cards WHERE id = $1',
      [TEST_IDS.stampCard2],
    );
    expect(otherStamp.rows[0].notification_time_sent).toBeNull();

    // exactly one notification row, tied to the location
    const { rows } = await pool.query(
      `SELECT * FROM notifications WHERE type = 'check_in' AND user_id = $1`,
      [TEST_IDS.user1],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(result.notification?.id);
    expect(rows[0].location_id).toBe(TEST_IDS.location1);
    expect(rows[0].status).toBe('sent');

    // counter bumped once for the whole check-in, not once per card
    const prefs = await prefsDAO.getUserNotificationPreferencesByUserID(TEST_IDS.user1);
    expect(prefs?.daily_notification_counter).toBe(1);
    expect(prefs?.last_notified_date?.getTime()).toBe(now.getTime());
  });

  test('returns an empty result at a business where the user has no cards', async () => {
    const business = await businessDAO.createBusiness({
      name: 'No Cards Here',
      type: 'cafe',
      external_id: null,
      owner_user_id: null,
      imported_at: null,
      source: 'osm',
    });
    const location = await locationDAO.createLocation({
      business_id: business.id,
      address: '1 Empty St',
      lat: 1,
      lng: 1,
      geofence_radius: 50,
      external_id: null,
      owner_user_id: null,
      imported_at: null,
      source: 'osm',
    });

    expect(await service.checkIn(location.id, TEST_IDS.user1)).toEqual(emptyResultAt(location.id));
  });

  test('returns an empty result when the only matching gift card has no events (derived balance 0)', async () => {
    const business = await businessDAO.createBusiness({
      name: 'Zero Balance Co',
      type: 'retail',
      external_id: null,
      owner_user_id: null,
      imported_at: null,
      source: 'osm',
    });
    const location = await locationDAO.createLocation({
      business_id: business.id,
      address: '2 Empty St',
      lat: 1,
      lng: 1,
      geofence_radius: 50,
      external_id: null,
      owner_user_id: null,
      imported_at: null,
      source: 'osm',
    });
    await giftCardDAO.createGiftCard(
      {
        user_id: TEST_IDS.user1,
        business_id: business.id,
        nickname: null,
        notes: null,
        currency: 'CAD',
        status: 'active',
      } as any,
      pool,
    );

    expect(await service.checkIn(location.id, TEST_IDS.user1)).toEqual(emptyResultAt(location.id));
  });

  test('rejects every relevant card with notifications_disabled when the real preferences row opts out', async () => {
    await prefsDAO.updateUserNotificationPreferencesByUserID(TEST_IDS.user1, {
      notifications_enabled: false,
    });

    try {
      const result = await service.checkIn(TEST_IDS.location1, TEST_IDS.user1);

      expect(result.eligible).toEqual([]);
      expect(result.rejected).toHaveLength(2);
      expect(result.rejected.every((r) => r.reason === 'notifications_disabled')).toBe(true);
      expect(result.notification).toBeNull();

      // a fully rejected check-in must not touch the counter
      const prefs = await prefsDAO.getUserNotificationPreferencesByUserID(TEST_IDS.user1);
      expect(prefs?.daily_notification_counter).toBe(0);
    } finally {
      // reset for isolation: later tests share TEST_IDS.user1
      await prefsDAO.updateUserNotificationPreferencesByUserID(TEST_IDS.user1, {
        notifications_enabled: true,
      });
    }
  });
  test('pushes to the user’s device and returns the sent row', async () => {
    const result = await service.checkIn(TEST_IDS.location1, TEST_IDS.user1);

    expect(result.notification?.status).toBe('sent');
    expect(result.notification?.sent_at).toBeInstanceOf(Date);
    expect(sender.calls).toHaveLength(1);
    expect(sender.calls[0].target.token).toBe('tok-check-in');
    expect(sender.calls[0].message.data.notification_id).toBe(result.notification?.id);
  });

  test('marks the notification failed when the user has no devices', async () => {
    await setDevices(TEST_IDS.user1, []);

    const result = await service.checkIn(TEST_IDS.location1, TEST_IDS.user1);

    expect(result.notification?.status).toBe('failed');
    expect(sender.calls).toHaveLength(0);
    const { rows } = await pool.query('SELECT status FROM notifications WHERE id = $1', [
      result.notification?.id,
    ]);
    expect(rows[0].status).toBe('failed');
  });

  test('pushes only after the notification is committed and visible to other connections', async () => {
    let statusSeenBySender: string | undefined;
    const probe: PushSender = {
      async send(_target, message) {
        const { rows } = await pool.query('SELECT status FROM notifications WHERE id = $1', [
          message.data.notification_id,
        ]);
        statusSeenBySender = rows[0]?.status;
        return { ok: true };
      },
    };

    await serviceWith(buildDeliveryService(probe)).checkIn(TEST_IDS.location1, TEST_IDS.user1);

    // `pending`: the sender saw the committed row before it was marked sent
    expect(statusSeenBySender).toBe('pending');
  });

  test('a delivery service that throws does not undo the check-in', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exploding: NotificationDeliveryService = {
      deliver: async () => {
        throw new Error('boom');
      },
    };

    const result = await serviceWith(exploding).checkIn(TEST_IDS.location1, TEST_IDS.user1);

    expect(result.notification?.status).toBe('pending');
    const { rows } = await pool.query('SELECT status FROM notifications WHERE id = $1', [
      result.notification?.id,
    ]);
    expect(rows[0].status).toBe('pending');
    const prefs = await prefsDAO.getUserNotificationPreferencesByUserID(TEST_IDS.user1);
    expect(prefs?.daily_notification_counter).toBe(1);
    errorSpy.mockRestore();
  });
  describe('attempt floor', () => {
    // A NULL cooldown falls back to the 3-hour default (`??` keeps an explicit 0), so 0
    // is how a test turns the cooldown off and leaves the floor as the only thing in the way.
    beforeEach(async () => {
      await pool.query(
        `UPDATE stamp_cards SET notification_cooldown_seconds = 0 WHERE user_id = $1`,
        [TEST_IDS.user1],
      );
      await pool.query(
        `UPDATE gift_cards SET notification_cooldown_seconds = 0 WHERE user_id = $1`,
        [TEST_IDS.user1],
      );
    });

    afterEach(async () => {
      await pool.query(
        `UPDATE stamp_cards SET notification_cooldown_seconds = NULL WHERE user_id = $1`,
        [TEST_IDS.user1],
      );
      await pool.query(
        `UPDATE gift_cards SET notification_cooldown_seconds = NULL WHERE user_id = $1`,
        [TEST_IDS.user1],
      );
    });
    async function checkInNotificationCount() {
      const { rows } = await pool.query(
        `SELECT COUNT(*) FROM notifications WHERE type = 'check_in' AND user_id = $1`,
        [TEST_IDS.user1],
      );
      return Number(rows[0].count);
    }

    test('a second check-in right after a failed one creates nothing, so the floor does not depend on delivery', async () => {
      await setDevices(TEST_IDS.user1, []);

      const first = await service.checkIn(TEST_IDS.location1, TEST_IDS.user1);
      expect(first.notification?.status).toBe('failed');

      const second = await service.checkIn(TEST_IDS.location1, TEST_IDS.user1);

      expect(second.eligible).toEqual([]);
      expect(second.rejected).toHaveLength(2);
      expect(second.rejected.every((r) => r.reason === 'recent_attempt')).toBe(true);
      expect(second.notification).toBeNull();
      expect(await checkInNotificationCount()).toBe(1);
    });

    test('allows another attempt once the floor has passed', async () => {
      await service.checkIn(TEST_IDS.location1, TEST_IDS.user1);

      const later = new Date(Date.now() + (ATTEMPT_FLOOR_SECONDS + 1) * 1000);
      const second = await service.checkIn(TEST_IDS.location1, TEST_IDS.user1, later);

      expect(second.eligible).toHaveLength(2);
      expect(second.notification).not.toBeNull();
      expect(await checkInNotificationCount()).toBe(2);
    });

    test('is per location: checking in somewhere else right after is not blocked', async () => {
      await service.checkIn(TEST_IDS.location1, TEST_IDS.user1);

      const elsewhere = await service.checkIn(TEST_IDS.location2, TEST_IDS.user1);

      expect(elsewhere.notification).not.toBeNull();
    });

    test('two simultaneous check-ins at one location create exactly one notification', async () => {
      const now = new Date(); // shared, so neither call sees a negative elapsed time
      const results = await Promise.all([
        service.checkIn(TEST_IDS.location1, TEST_IDS.user1, now),
        service.checkIn(TEST_IDS.location1, TEST_IDS.user1, now),
      ]);

      expect(results.filter((r) => r.notification !== null)).toHaveLength(1);
      const loser = results.find((r) => r.notification === null)!;
      expect(loser.rejected.every((r) => r.reason === 'recent_attempt')).toBe(true);
      expect(await checkInNotificationCount()).toBe(1);
    });
  });

  describe('quota refund after a failed send', () => {
    const outage = () =>
      createFakePushSender({ 'tok-check-in': { ok: false, reason: 'unavailable' } });
    const deadToken = () =>
      createFakePushSender({ 'tok-check-in': { ok: false, reason: 'invalid_token' } });

    async function claims() {
      const stamp = await pool.query(
        'SELECT notification_time_sent FROM stamp_cards WHERE id = $1',
        [TEST_IDS.stampCard1],
      );
      const gift = await pool.query('SELECT notification_time_sent FROM gift_cards WHERE id = $1', [
        TEST_IDS.giftCard1,
      ]);
      return {
        stamp: stamp.rows[0].notification_time_sent as Date | null,
        gift: gift.rows[0].notification_time_sent as Date | null,
      };
    }

    async function counter() {
      const prefs = await prefsDAO.getUserNotificationPreferencesByUserID(TEST_IDS.user1);
      return prefs?.daily_notification_counter;
    }

    test.each([
      ['an outage', async () => serviceWith(buildDeliveryService(outage()))],
      ['an invalid token', async () => serviceWith(buildDeliveryService(deadToken()))],
      [
        'no registered device',
        async () => {
          await setDevices(TEST_IDS.user1, []);
          return service;
        },
      ],
    ])(
      '%s gives back the counter and both card claims; the notification stays failed',
      async (_label, build) => {
        const failing = await build();

        const result = await failing.checkIn(TEST_IDS.location1, TEST_IDS.user1);

        expect(result.notification?.status).toBe('failed');
        expect(await counter()).toBe(0);
        expect(await claims()).toEqual({ stamp: null, gift: null });
      },
    );

    test('restores the exact previous notification_time_sent, not just null', async () => {
      const previous = new Date(Date.now() - 4 * 60 * 60 * 1000); // past the 3h default cooldown
      await pool.query('UPDATE stamp_cards SET notification_time_sent = $1 WHERE id = $2', [
        previous,
        TEST_IDS.stampCard1,
      ]);

      await serviceWith(buildDeliveryService(outage())).checkIn(TEST_IDS.location1, TEST_IDS.user1);

      expect((await claims()).stamp?.getTime()).toBe(previous.getTime());
    });

    test('after a failed send the attempt floor, not the cooldown, blocks an immediate retry', async () => {
      await serviceWith(buildDeliveryService(outage())).checkIn(TEST_IDS.location1, TEST_IDS.user1);

      const retry = await service.checkIn(TEST_IDS.location1, TEST_IDS.user1);

      expect(retry.notification).toBeNull();
      expect(retry.rejected).toHaveLength(2);
      expect(retry.rejected.every((r) => r.reason === 'recent_attempt')).toBe(true);
    });

    test('once the floor has passed, the retry delivers and uses the budget normally', async () => {
      await serviceWith(buildDeliveryService(outage())).checkIn(TEST_IDS.location1, TEST_IDS.user1);

      const later = new Date(Date.now() + (ATTEMPT_FLOOR_SECONDS + 1) * 1000);
      const retry = await service.checkIn(TEST_IDS.location1, TEST_IDS.user1, later);

      expect(retry.notification?.status).toBe('sent');
      expect(await counter()).toBe(1);
      const { stamp, gift } = await claims();
      expect(stamp).not.toBeNull();
      expect(gift).not.toBeNull();
    });

    test('never undoes a claim made after ours', async () => {
      const later = new Date(Date.now() + 60_000);
      const racing: PushSender = {
        async send() {
          await pool.query('UPDATE stamp_cards SET notification_time_sent = $1 WHERE id = $2', [
            later,
            TEST_IDS.stampCard1,
          ]);
          return { ok: false, reason: 'unavailable' };
        },
      };

      await serviceWith(buildDeliveryService(racing)).checkIn(TEST_IDS.location1, TEST_IDS.user1);

      const { stamp, gift } = await claims();
      expect(stamp?.getTime()).toBe(later.getTime()); // the later claim survives
      expect(gift).toBeNull(); // ours was released
    });
  });
});

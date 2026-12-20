import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import { authHeader } from '../helpers/auth';
import pool from '../../lib/db';
import { insertOtherUser, insertPrivateLocation } from '../helpers/visibility';
import { setDevices } from '../helpers/pushDelivery';

const BASE_URL = process.env.TEST_BASE_URL ?? 'http://localhost:3001';

let auth: Awaited<ReturnType<typeof authHeader>>;

beforeAll(async () => {
  await clearAll();
  await seed();
  auth = await authHeader();
});

afterAll(async () => {
  await clearAll();
});

// Authenticated as user1. Not async: it must return the supertest Test
// itself so callers can chain .expect().
function checkIn(locationId: string, payload?: object) {
  const req = request(BASE_URL).post(`/api/v1/locations/${locationId}/check-in`).set(auth);
  return payload === undefined ? req : req.send(payload);
}

describe('check-in route', () => {
  describe('authentication', () => {
    test('POST returns 401 without a token', async () => {
      const response = await request(BASE_URL)
        .post(`/api/v1/locations/${TEST_IDS.location1}/check-in`)
        .expect(401);
      expect(response.body.error).toBeDefined();
    });

    test('POST returns 401 for an invalid token', async () => {
      await request(BASE_URL)
        .post(`/api/v1/locations/${TEST_IDS.location1}/check-in`)
        .set('Authorization', 'Bearer not-a-real-token')
        .expect(401);
    });

    test('POST returns 401, not 400, for a malformed location id without a token', async () => {
      // requireAuth runs before validateUUID
      await request(BASE_URL).post('/api/v1/locations/not-a-uuid/check-in').expect(401);
    });

    test('POST ignores a user_id in the body and uses the token user', async () => {
      // If the body were read, this nonexistent user would produce a 404.
      await checkIn(TEST_IDS.location1, { user_id: TEST_IDS.userNonExistent }).expect(204);
    });
  });

  describe('authenticated', () => {
    test('POST returns 204 for the token user at a valid location', async () => {
      const response = await checkIn(TEST_IDS.location1).expect(204);
      expect(response.body).toEqual({});
    });

    test('POST returns 204 with no request body at all', async () => {
      // Previously request.json() threw on an empty body and surfaced as a 500
      await checkIn(TEST_IDS.location1).expect(204);
    });

    test('POST returns 400 for a malformed location id', async () => {
      await checkIn('not-a-uuid').expect(400);
    });

    test('POST returns 404 for a non-existent location', async () => {
      const response = await checkIn(TEST_IDS.locationNonExistent).expect(404);
      expect(response.body.error).toBeDefined();
    });

    test("POST returns 404 for another user's private location", async () => {
      const otherId = await insertOtherUser();
      const locId = await insertPrivateLocation(TEST_IDS.business1, otherId);

      const response = await checkIn(locId).expect(404);
      expect(response.body.error).toBeDefined();
    });

    test('POST returns 404 for a soft-deleted location', async () => {
      const { rows } = await pool.query(
        `INSERT INTO locations (business_id, address, lat, lng, geofence_radius, deleted, deleted_at, source)
     VALUES ($1, 'Gone', 1, 1, 50, true, now(), 'osm') RETURNING id`,
        [TEST_IDS.business1],
      );

      await checkIn(rows[0].id).expect(404);
    });
  });
  describe('check-in route: push delivery', () => {
    beforeEach(async () => {
      await pool.query(`DELETE FROM notifications WHERE type = 'check_in'`);
      await pool.query(`UPDATE stamp_cards SET notification_time_sent = NULL WHERE user_id = $1`, [
        TEST_IDS.user1,
      ]);
      await pool.query(`UPDATE gift_cards SET notification_time_sent = NULL WHERE user_id = $1`, [
        TEST_IDS.user1,
      ]);
      await pool.query(
        `UPDATE user_notification_preferences
       SET daily_notification_counter = 0, last_notified_date = NULL WHERE user_id = $1`,
        [TEST_IDS.user1],
      );
      await setDevices(TEST_IDS.user1, []);
    });

    async function latestCheckInNotification() {
      const response = await request(BASE_URL)
        .get(`/api/v1/users/${TEST_IDS.user1}/notifications`)
        .set(auth)
        .expect(200);
      return response.body.find((n: { type: string }) => n.type === 'check_in');
    }

    test('a registered device gets the push: the notification is sent', async () => {
      await request(BASE_URL)
        .post(`/api/v1/users/${TEST_IDS.user1}/device-tokens`)
        .set(auth)
        .send({ platform: 'ios', token: `tok-${crypto.randomUUID()}` })
        .expect(200);

      await checkIn(TEST_IDS.location1).expect(204);

      const notification = await latestCheckInNotification();
      expect(notification.status).toBe('sent');
      expect(notification.sent_at).not.toBeNull();
    });

    test('no registered device: the notification is failed', async () => {
      await checkIn(TEST_IDS.location1).expect(204);

      const notification = await latestCheckInNotification();
      expect(notification.status).toBe('failed');
      expect(notification.sent_at).toBeNull();
    });
  });
});

import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createNotificationDAO } from '../../dao';
import { NOTIFICATION_STATUSES } from '../../models/notification.model';
import { authHeader } from '../helpers/auth';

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

async function insertOtherUsersNotification() {
  const { rows: u } = await pool.query(
    `INSERT INTO users (email, timezone) VALUES ($1, 'UTC') RETURNING id`,
    [`other-${crypto.randomUUID()}@example.com`],
  );
  const { rows: n } = await pool.query(
    `INSERT INTO notifications (user_id, type, status) VALUES ($1, 'check_in', 'pending') RETURNING id`,
    [u[0].id],
  );
  return n[0].id as string;
}

describe('notifications routes', () => {
  describe('GET /notifications/:id', () => {
    test('returns a notification', async () => {
      const response = await request(BASE_URL)
        .get(`/api/v1/notifications/${TEST_IDS.notification1}`)
        .set(auth)
        .expect(200);
      expect(response.body.id).toBe(TEST_IDS.notification1);
    });

    test('returns 400 for an invalid id', async () => {
      await request(BASE_URL).get('/api/v1/notifications/999999').set(auth).expect(400);
    });

    test('returns 404 for a non-existent notification', async () => {
      // no notificationNonExistent in TEST_IDS; a random UUID is equivalent
      await request(BASE_URL)
        .get(`/api/v1/notifications/${crypto.randomUUID()}`)
        .set(auth)
        .expect(404);
    });
  });

  describe('GET /users/:userId/notifications', () => {
    test('returns the seeded notifications for a user', async () => {
      const response = await request(BASE_URL)
        .get(`/api/v1/users/${TEST_IDS.user1}/notifications`)
        .set(auth)
        .expect(200);

      expect(response.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: TEST_IDS.notification1 }),
          expect.objectContaining({ id: TEST_IDS.notification2 }),
        ]),
      );
    });

    test('returns 403 for a different user', async () => {
      await request(BASE_URL)
        .get(`/api/v1/users/${TEST_IDS.userNonExistent}/notifications`)
        .set(auth)
        .expect(403);
    });

    test('returns 400 for an invalid user id', async () => {
      await request(BASE_URL).get('/api/v1/users/not-a-uuid/notifications').set(auth).expect(400);
    });
  });

  describe('POST /notifications/:id/read', () => {
    test('marks a notification as read', async () => {
      const response = await request(BASE_URL)
        .post(`/api/v1/notifications/${TEST_IDS.notification1}/read`)
        .set(auth)
        .expect(200);

      expect(response.body.id).toBe(TEST_IDS.notification1);
      expect(response.body.status).toBe('read');
    });

    test('is idempotent: marking an already-read notification returns it again', async () => {
      await request(BASE_URL)
        .post(`/api/v1/notifications/${TEST_IDS.notification2}/read`)
        .set(auth)
        .expect(200);

      const second = await request(BASE_URL)
        .post(`/api/v1/notifications/${TEST_IDS.notification2}/read`)
        .set(auth)
        .expect(200);

      expect(second.body.status).toBe('read');
    });

    test('persists: a later GET shows the read status', async () => {
      const response = await request(BASE_URL)
        .get(`/api/v1/notifications/${TEST_IDS.notification1}`)
        .set(auth)
        .expect(200);
      expect(response.body.status).toBe('read');
    });

    test('returns 400 for an invalid id', async () => {
      await request(BASE_URL).post('/api/v1/notifications/999999/read').set(auth).expect(400);
    });

    test('returns 404 for a non-existent notification', async () => {
      await request(BASE_URL)
        .post(`/api/v1/notifications/${crypto.randomUUID()}/read`)
        .set(auth)
        .expect(404);
    });
  });
});

// Drift guard: exercises the real CHECK constraint for every value in the
// TS const. If a status is added to NOTIFICATION_STATUSES but not to
// init.sql (or vice versa), this fails. Goes through the DAO since no
// HTTP route accepts arbitrary statuses anymore.
describe('notification status: TS enum <-> SQL CHECK constraint', () => {
  const notificationDAO = createNotificationDAO(pool);

  test.each(NOTIFICATION_STATUSES)('DAO accepts status %s', async (status) => {
    const updated = await notificationDAO.updateNotificationByID(TEST_IDS.notification2, {
      status,
    });
    expect(updated?.status).toBe(status);
  });

  test('database rejects a status outside the enum', async () => {
    await expect(
      pool.query('UPDATE notifications SET status = $1 WHERE id = $2', [
        'banana',
        TEST_IDS.notification2,
      ]),
    ).rejects.toThrow();
  });
});

describe('ownership', () => {
  test.each([
    ['get', (id: string) => `/api/v1/notifications/${id}`],
    ['post', (id: string) => `/api/v1/notifications/${id}/read`],
  ] as const)('%s returns 401 without a token', async (m, path) => {
    await request(BASE_URL)[m](path(TEST_IDS.notification1)).expect(401);
  });

  test.each([
    ['get', (id: string) => `/api/v1/notifications/${id}`],
    ['post', (id: string) => `/api/v1/notifications/${id}/read`],
  ] as const)(
    "%s returns 404 for another user's notification, same as a missing one",
    async (m, path) => {
      const otherId = await insertOtherUsersNotification();

      const notYours = await request(BASE_URL)[m](path(otherId)).set(auth).expect(404);
      const missing = await request(BASE_URL)[m](path(crypto.randomUUID())).set(auth).expect(404);

      expect(notYours.body).toEqual(missing.body);
    },
  );

  test("mark-as-read leaves another user's notification untouched", async () => {
    const otherId = await insertOtherUsersNotification();

    await request(BASE_URL).post(`/api/v1/notifications/${otherId}/read`).set(auth).expect(404);

    const { rows } = await pool.query('SELECT status FROM notifications WHERE id = $1', [otherId]);
    expect(rows[0].status).toBe('pending');
  });
});

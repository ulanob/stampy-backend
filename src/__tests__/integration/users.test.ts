import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import { createUserService } from '../../services/user.service';
import { createUserDAO, createUserNotificationPreferencesDAO } from '../../dao';
import pool from '../../lib/db';
import type { UserNotificationPreferencesDAO } from '../../dao';
import { authHeader } from '../helpers/auth';

const BASE_URL = process.env.TEST_BASE_URL ?? 'http://localhost:3001';

let auth: Awaited<ReturnType<typeof authHeader>>;

const userUrl = (id: string) => `/api/v1/users/${id}`;

beforeAll(async () => {
  await clearAll();
  await seed();
  auth = await authHeader();
});

afterEach(async () => {
  await pool.query(`UPDATE users SET display_name = NULL, timezone = 'UTC' WHERE id = $1`, [
    TEST_IDS.user1,
  ]);
});

afterAll(async () => {
  await clearAll();
});

describe('users', () => {
  // --- the collection routes were removed: users are created from a verified token ---

  test.each(['get', 'post'] as const)('%s /api/v1/users is not exposed', async (m) => {
    const res = await request(BASE_URL)[m]('/api/v1/users').set(auth).send({});
    // no handler at this path: 404 (no route) or 405 (route without that method)
    expect([404, 405]).toContain(res.status);
  });

  // --- user creation, exercised at the service level against the real DB ---

  describe('createUser (service, real DAOs)', () => {
    const service = createUserService(
      createUserDAO(pool),
      createUserNotificationPreferencesDAO(pool),
      pool,
    );

    test('also creates default notification preferences', async () => {
      const created = await service.createUser({
        email: `prefs-${crypto.randomUUID()}@example.com`,
        display_name: null,
        auth_provider_id: null,
        timezone: 'America/Vancouver',
      });

      const { rows } = await pool.query(
        'SELECT notifications_enabled FROM user_notification_preferences WHERE user_id = $1',
        [created.id],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].notifications_enabled).toBe(true);
    });

    test('allows multiple users with a null email (UNIQUE permits multiple NULLs)', async () => {
      const base = { display_name: null, email: null, timezone: 'America/Vancouver' };

      await service.createUser({ ...base, auth_provider_id: `sub-${crypto.randomUUID()}` });
      await service.createUser({ ...base, auth_provider_id: `sub-${crypto.randomUUID()}` });
    });

    test('creates a user without an email', async () => {
      const created = await service.createUser({
        display_name: null,
        auth_provider_id: `sub-${crypto.randomUUID()}`,
        timezone: 'America/Vancouver',
      });

      expect(created.email).toBeNull();
    });
  });

  // --- /users/:userId, scoped to the token user ---

  describe('/users/:userId', () => {
    describe('authentication and scoping', () => {
      test.each(['get', 'patch', 'delete'] as const)(
        '%s returns 401 without a token',
        async (m) => {
          await request(BASE_URL)[m](userUrl(TEST_IDS.user1)).expect(401);
        },
      );

      test.each(['get', 'patch', 'delete'] as const)(
        '%s returns 403 for another (or nonexistent) user id',
        async (m) => {
          const res = await request(BASE_URL)
            [m](userUrl(TEST_IDS.userNonExistent))
            .set(auth)
            .expect(403);
          expect(res.body.error).toBeDefined();
        },
      );

      test('returns 400 for a malformed id', async () => {
        await request(BASE_URL).get(userUrl('999999')).set(auth).expect(400);
      });

      test('returns 401, not 400, for a malformed id without a token', async () => {
        await request(BASE_URL).get(userUrl('999999')).expect(401);
      });
    });

    describe('GET', () => {
      test('returns the token user without internal fields', async () => {
        const res = await request(BASE_URL).get(userUrl(TEST_IDS.user1)).set(auth).expect(200);

        expect(res.body.id).toBe(TEST_IDS.user1);
        expect(res.body).not.toHaveProperty('auth_provider_id');
        expect(res.body).not.toHaveProperty('deleted');
        expect(res.body).not.toHaveProperty('deleted_at');
      });
    });

    describe('PATCH', () => {
      // user1 is shared across the file, so put it back after each test
      afterEach(async () => {
        await request(BASE_URL)
          .patch(userUrl(TEST_IDS.user1))
          .set(auth)
          .send({ display_name: null, timezone: 'UTC' });
      });

      test('updates display_name and omits internal fields', async () => {
        const res = await request(BASE_URL)
          .patch(userUrl(TEST_IDS.user1))
          .set(auth)
          .send({ display_name: 'Updated Name' })
          .expect(200);

        expect(res.body.display_name).toBe('Updated Name');
        expect(res.body).not.toHaveProperty('auth_provider_id');
      });

      test('ignores email and auth_provider_id in the body', async () => {
        const before = await request(BASE_URL).get(userUrl(TEST_IDS.user1)).set(auth).expect(200);

        const res = await request(BASE_URL)
          .patch(userUrl(TEST_IDS.user1))
          .set(auth)
          .send({
            email: 'hacked@evil.com',
            auth_provider_id: 'evil-sub',
            display_name: 'New Name',
          })
          .expect(200);

        expect(res.body.email).toBe(before.body.email);
        expect(res.body.display_name).toBe('New Name');

        // still authenticates as the same user, so the sub was not overwritten
        await request(BASE_URL).get(userUrl(TEST_IDS.user1)).set(auth).expect(200);
      });

      test('returns 400 for an invalid timezone', async () => {
        const res = await request(BASE_URL)
          .patch(userUrl(TEST_IDS.user1))
          .set(auth)
          .send({ timezone: 'Not/A/Real/Zone' })
          .expect(400);

        expect(res.body.error).toBe('Invalid timezone');
      });
    });

    // DELETE success / already-deleted paths: needs the second Cognito test user
    // (see backlog). Service-level behaviour is covered by the unit tests.
  });

  // exception: test atomicity of createUser in user.service.ts
  describe('createUser — transaction rollback', () => {
    test('does not persist a user when the preferences insert fails', async () => {
      const userDAO = createUserDAO(pool);
      const brokenPreferencesDAO: UserNotificationPreferencesDAO = {
        ...createUserNotificationPreferencesDAO(pool),
        createUserNotificationPreferences: async () => {
          throw new Error('forced failure');
        },
      };
      const service = createUserService(userDAO, brokenPreferencesDAO, pool);

      await expect(
        service.createUser({
          email: 'rollback-test@example.com',
          display_name: null,
          auth_provider_id: null,
          timezone: 'America/Vancouver',
        }),
      ).rejects.toThrow('forced failure');

      const result = await pool.query('SELECT * FROM users WHERE email = $1', [
        'rollback-test@example.com',
      ]);
      expect(result.rows.length).toBe(0);
    });
  });
});

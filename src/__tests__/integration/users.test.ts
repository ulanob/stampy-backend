import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import { CreateUserInput } from '../../models/user.model';
import { createUserService } from '../../services/user.service';
import { createUserDAO, createUserNotificationPreferencesDAO } from '../../dao';
import pool from '../../lib/db';
import type { UserNotificationPreferencesDAO } from '../../dao';
import { authHeader } from '../helpers/auth';

const BASE_URL = process.env.TEST_BASE_URL ?? 'http://localhost:3001';

let auth: Awaited<ReturnType<typeof authHeader>>;

async function createUser(payload: CreateUserInput) {
  return request(BASE_URL).post('/api/v1/users').send(payload).expect(201);
}

const userUrl = (id: string) => `/api/v1/users/${id}`;

beforeAll(async () => {
  await clearAll();
  await seed();
  auth = await authHeader();
});

afterAll(async () => {
  await clearAll();
});

describe('users', () => {
  // --- public collection routes (decision pending: public or admin-only) ---

  test('GET /api/v1/users returns a list of users', async () => {
    const response = await request(BASE_URL).get('/api/v1/users').expect(200);

    expect(response.body).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: TEST_IDS.user1 })]),
    );
  });

  describe('POST /api/v1/users', () => {
    test('creates a user', async () => {
      const body: CreateUserInput = {
        email: 'new-user@example.com',
        display_name: null,
        auth_provider_id: null,
        timezone: 'America/Vancouver',
      };

      const response = await request(BASE_URL)
        .post('/api/v1/users')
        .send(body)
        .set('Accept', 'application/json')
        .expect(201);

      expect(response.body).toEqual(
        expect.objectContaining({
          email: 'new-user@example.com',
          display_name: null,
          auth_provider_id: null,
        }),
      );
    });

    test('also creates default notification preferences', async () => {
      const { body: created } = await createUser({
        email: 'prefs-check@example.com',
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

    test('rejects missing timezone', async () => {
      const response = await request(BASE_URL)
        .post('/api/v1/users')
        .send({ email: 'no-timezone@example.com', display_name: null, auth_provider_id: null })
        .expect(400);

      expect(response.body.error).toBeDefined();
    });

    test('creates a user without an email', async () => {
      const response = await request(BASE_URL)
        .post('/api/v1/users')
        .send({
          display_name: null,
          auth_provider_id: 'cognito-sub-no-email',
          timezone: 'America/Vancouver',
        })
        .expect(201);

      expect(response.body).toEqual(
        expect.objectContaining({ email: null, auth_provider_id: 'cognito-sub-no-email' }),
      );
    });

    test('allows multiple users with a null email (UNIQUE permits multiple NULLs)', async () => {
      const payload = { display_name: null, timezone: 'America/Vancouver' };

      await request(BASE_URL)
        .post('/api/v1/users')
        .send({ ...payload, auth_provider_id: 'sub-null-email-1' })
        .expect(201);
      await request(BASE_URL)
        .post('/api/v1/users')
        .send({ ...payload, auth_provider_id: 'sub-null-email-2' })
        .expect(201);
    });

    test('returns 400 for invalid email', async () => {
      const response = await request(BASE_URL)
        .post('/api/v1/users')
        .send({
          email: 'not-an-email',
          display_name: null,
          auth_provider_id: null,
          timezone: 'America/Vancouver',
        })
        .expect(400);

      expect(response.body.error).toBe('Invalid email');
    });

    test('returns 400 for invalid timezone', async () => {
      const response = await request(BASE_URL)
        .post('/api/v1/users')
        .send({
          email: 'bad-timezone@example.com',
          display_name: null,
          auth_provider_id: null,
          timezone: 'Not/A/Real/Zone',
        })
        .expect(400);

      expect(response.body.error).toBe('Invalid timezone');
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

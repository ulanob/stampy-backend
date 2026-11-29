import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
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

    test('POST returns 404 for a soft-deleted location', async () => {
      const { body: created } = await request(BASE_URL)
        .post('/api/v1/locations')
        .send({
          business_id: TEST_IDS.business1,
          address: 'Temp',
          lat: 1,
          lng: 1,
          geofence_radius: 50,
        })
        .expect(201);

      await request(BASE_URL).delete(`/api/v1/locations/${created.id}`).expect(204);

      await checkIn(created.id).expect(404);
    });
  });
});

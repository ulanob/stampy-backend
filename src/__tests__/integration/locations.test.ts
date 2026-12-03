import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { authHeader } from '../helpers/auth';
import {
  insertOtherUser,
  insertPrivateBusiness,
  insertPrivateLocation,
} from '../helpers/visibility';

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

describe('locations', () => {
  describe('authentication', () => {
    test.each(['', `/${TEST_IDS.location1}`, '/999999', `?business_id=${TEST_IDS.business1}`])(
      'GET /api/v1/locations%s returns 401 without a token',
      async (suffix) => {
        await request(BASE_URL).get(`/api/v1/locations${suffix}`).expect(401);
      },
    );
  });

  test('GET /api/v1/locations returns a list of locations', async () => {
    const response = await request(BASE_URL).get('/api/v1/locations').set(auth).expect(200);

    expect(response.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: TEST_IDS.location1 }),
        expect.objectContaining({ id: TEST_IDS.location2 }),
      ]),
    );
  });

  test('GET /api/v1/locations?business_id= filters by business', async () => {
    const response = await request(BASE_URL)
      .get(`/api/v1/locations?business_id=${TEST_IDS.business1}`)
      .set(auth)
      .expect(200);

    expect(response.body).toEqual(
      expect.arrayContaining([expect.objectContaining({ business_id: TEST_IDS.business1 })]),
    );
    for (const location of response.body) {
      expect(location.business_id).toBe(TEST_IDS.business1);
    }
  });

  test('GET /api/v1/locations?business_id= returns 400 for a malformed business_id', async () => {
    await request(BASE_URL).get('/api/v1/locations?business_id=not-a-uuid').set(auth).expect(400);
  });

  test('GET /api/v1/locations?business_id= returns 404 for a non-existent business', async () => {
    const response = await request(BASE_URL)
      .get(`/api/v1/locations?business_id=${TEST_IDS.businessNonExistent}`)
      .set(auth)
      .expect(404);

    expect(response.body.error).toBeDefined();
  });

  test('GET /api/v1/locations?business_id= returns 404 when the business has no locations', async () => {
    const { rows } = await pool.query(
      `INSERT INTO businesses (name, type, source) VALUES ('No Locations Yet', 'retail', 'osm') RETURNING id`,
    );

    const response = await request(BASE_URL)
      .get(`/api/v1/locations?business_id=${rows[0].id}`)
      .set(auth)
      .expect(404);

    expect(response.body.error).toBeDefined();
  });

  test('GET /api/v1/locations/:id returns a location', async () => {
    const response = await request(BASE_URL)
      .get(`/api/v1/locations/${TEST_IDS.location1}`)
      .set(auth)
      .expect(200);

    expect(response.body).toEqual(expect.objectContaining({ id: TEST_IDS.location1 }));
  });

  test('GET /api/v1/locations/:id returns 400 for invalid ID format', async () => {
    await request(BASE_URL).get('/api/v1/locations/999999').set(auth).expect(400);
  });

  test('GET /api/v1/locations/:id returns 404 for location not found', async () => {
    await request(BASE_URL)
      .get(`/api/v1/locations/${TEST_IDS.locationNonExistent}`)
      .set(auth)
      .expect(404);
  });

  test('GET /api/v1/locations/:id returns 404 for a soft-deleted location', async () => {
    const { rows } = await pool.query(
      `INSERT INTO locations (business_id, address, lat, lng, geofence_radius, source, deleted, deleted_at)
       VALUES ($1, 'Gone', 1, 1, 50, 'osm', true, now()) RETURNING id`,
      [TEST_IDS.business1],
    );

    await request(BASE_URL).get(`/api/v1/locations/${rows[0].id}`).set(auth).expect(404);
  });

  test.each(['post', 'patch', 'delete'] as const)(
    '%s on locations is not exposed (writes are not available over HTTP)',
    async (m) => {
      const url = m === 'post' ? '/api/v1/locations' : `/api/v1/locations/${TEST_IDS.location1}`;
      await request(BASE_URL)[m](url).set(auth).send({}).expect(405);
    },
  );

  describe('visibility', () => {
    test("another user's private location is a 404 and absent from lists", async () => {
      const otherId = await insertOtherUser();
      const locId = await insertPrivateLocation(TEST_IDS.business1, otherId);

      await request(BASE_URL).get(`/api/v1/locations/${locId}`).set(auth).expect(404);

      const all = await request(BASE_URL).get('/api/v1/locations').set(auth).expect(200);
      expect(all.body.map((l: { id: string }) => l.id)).not.toContain(locId);

      const byBusiness = await request(BASE_URL)
        .get(`/api/v1/locations?business_id=${TEST_IDS.business1}`)
        .set(auth)
        .expect(200);
      expect(byBusiness.body.map((l: { id: string }) => l.id)).not.toContain(locId);
    });

    test("locations of another user's private business are a 404", async () => {
      const otherId = await insertOtherUser();
      const businessId = await insertPrivateBusiness(otherId);
      await insertPrivateLocation(businessId, otherId); // non-empty, so only visibility can 404

      await request(BASE_URL)
        .get(`/api/v1/locations?business_id=${businessId}`)
        .set(auth)
        .expect(404);
    });

    test("the caller's own private location is visible", async () => {
      const ownId = await insertPrivateLocation(TEST_IDS.business1, TEST_IDS.user1);
      await request(BASE_URL).get(`/api/v1/locations/${ownId}`).set(auth).expect(200);
    });
  });
});

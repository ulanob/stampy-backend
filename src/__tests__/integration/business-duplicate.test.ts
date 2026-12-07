import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createBusinessDAO, createLocationDAO } from '../../dao';
import { toBoundingBox } from '../../services/geo';
import { normalizeBusinessName } from '../../services/helpers.service';

const businessDAO = createBusinessDAO(pool);
const locationDAO = createLocationDAO(pool);

// seeded: 'Test Business 1' at 49.2827, -123.1207
const LAT = 49.2827;
const LNG = -123.1207;
const RADIUS = 100;

function find(viewerId: string, name: string, lat = LAT, lng = LNG, executor?: any) {
  return businessDAO.findNearbyBusinessByName(
    viewerId,
    normalizeBusinessName(name),
    toBoundingBox(lat, lng, RADIUS),
    RADIUS,
    executor,
  );
}

async function createPrivate(ownerId: string, name: string) {
  const business = await businessDAO.createBusiness({
    name,
    type: 'cafe',
    source: 'user',
    external_id: null,
    owner_user_id: ownerId,
    imported_at: null,
  });
  const location = await locationDAO.createLocation({
    business_id: business.id,
    address: '1 Private St',
    lat: LAT,
    lng: LNG,
    geofence_radius: 100,
    source: 'user',
    external_id: null,
    owner_user_id: ownerId,
    imported_at: null,
  });
  return { business, location };
}

async function createOtherUser() {
  const { rows } = await pool.query(`INSERT INTO users (email) VALUES ($1) RETURNING id`, [
    `other-${crypto.randomUUID()}@example.com`,
  ]);
  return rows[0].id as string;
}

beforeAll(async () => {
  await clearAll();
  await seed();
});
afterAll(async () => {
  await clearAll();
});

describe('findNearbyBusinessByName', () => {
  test('matches ignoring case and extra whitespace, returning the location', async () => {
    const match = await find(TEST_IDS.user1, '  TEST   business 1 ');
    expect(match?.business.id).toBe(TEST_IDS.business1);
    expect(match?.location_id).toBe(TEST_IDS.location1);
  });

  test('matches inside the radius (~55 m) but not outside it (~220 m)', async () => {
    expect(await find(TEST_IDS.user1, 'Test Business 1', LAT + 0.0005)).not.toBeNull();
    expect(await find(TEST_IDS.user1, 'Test Business 1', LAT + 0.002)).toBeNull();
  });

  test('does not match a different name', async () => {
    expect(await find(TEST_IDS.user1, 'Test Business 2')).toBeNull();
  });

  test("another user's private business is not a duplicate and is not leaked", async () => {
    const { business } = await createPrivate(TEST_IDS.user1, 'Secret Cafe');
    const otherUser = await createOtherUser();

    expect((await find(TEST_IDS.user1, 'Secret Cafe'))?.business.id).toBe(business.id);
    expect(await find(otherUser, 'Secret Cafe')).toBeNull();
  });

  test('ignores deleted businesses', async () => {
    const { business } = await createPrivate(TEST_IDS.user1, 'Gone Cafe');
    await businessDAO.deleteBusinessByID(business.id);
    expect(await find(TEST_IDS.user1, 'Gone Cafe')).toBeNull();
  });

  test('sees uncommitted rows when given the transaction executor', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await businessDAO
        .createBusiness(
          {
            name: 'Uncommitted Cafe',
            type: 'cafe',
            source: 'user',
            external_id: null,
            owner_user_id: TEST_IDS.user1,
            imported_at: null,
          },
          client,
        )
        .then((b) =>
          locationDAO.createLocation(
            {
              business_id: b.id,
              address: 'Tx St',
              lat: LAT,
              lng: LNG,
              geofence_radius: 100,
              source: 'user',
              external_id: null,
              owner_user_id: TEST_IDS.user1,
              imported_at: null,
            },
            client,
          ),
        );

      expect(await find(TEST_IDS.user1, 'Uncommitted Cafe', LAT, LNG, client)).not.toBeNull();
      expect(await find(TEST_IDS.user1, 'Uncommitted Cafe')).toBeNull(); // via pool
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});

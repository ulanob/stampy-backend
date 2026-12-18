import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { authHeader } from '../helpers/auth';
import { insertOtherUser } from '../helpers/visibility';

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

const search = (q: string, lat: number, lng: number, extra = '') =>
  request(BASE_URL)
    .get(`/api/v1/businesses/search?q=${encodeURIComponent(q)}&lat=${lat}&lng=${lng}${extra}`)
    .set(auth);

const businessIds = (body: { business: { id: string } }[]) => body.map((r) => r.business.id);

async function insertBusiness(name: string, ownerId: string | null = null) {
  const { rows } = await pool.query(
    `INSERT INTO businesses (name, type, source, owner_user_id)
     VALUES ($1, 'cafe', $2, $3) RETURNING id`,
    [name, ownerId ? 'user' : 'osm', ownerId],
  );
  return rows[0].id as string;
}

async function insertLocation(
  businessId: string,
  lat: number,
  lng: number,
  opts: { ownerId?: string | null; deleted?: boolean } = {},
) {
  const { rows } = await pool.query(
    `INSERT INTO locations (business_id, address, lat, lng, geofence_radius, source, owner_user_id, deleted)
     VALUES ($1, 'x', $2, $3, 50, $4, $5, $6) RETURNING id`,
    [
      businessId,
      lat,
      lng,
      opts.ownerId ? 'user' : 'osm',
      opts.ownerId ?? null,
      opts.deleted ?? false,
    ],
  );
  return rows[0].id as string;
}

// These tests run against the real server, so they must never reach the OSM
// fallback: every search that expects results has a local match (a shared
// control business), and nothing here sends more=true. The fallback itself is
// covered by business-search-flow.test.ts with a fake source.
describe('GET /businesses/search', () => {
  describe('request handling', () => {
    test('returns 401 without a token', async () => {
      await request(BASE_URL).get('/api/v1/businesses/search?q=abc&lat=1&lng=1').expect(401);
    });

    test('is routed to search, not parsed as a business id', async () => {
      const response = await request(BASE_URL)
        .get('/api/v1/businesses/search')
        .set(auth)
        .expect(400);
      expect(response.body.error).toContain('q'); // "Invalid ID format" would mean [id] matched
    });

    test.each([
      ['missing q', '?lat=1&lng=1'],
      ['blank q', '?q=%20%20&lat=1&lng=1'],
      ['a one-character q', '?q=a&lat=1&lng=1'],
      ['a q over 100 characters', `?q=${'x'.repeat(101)}&lat=1&lng=1`],
      ['missing lat', '?q=abc&lng=1'],
      ['missing lng', '?q=abc&lat=1'],
      ['non-numeric lat', '?q=abc&lat=abc&lng=1'],
      ['out-of-range lat', '?q=abc&lat=200&lng=1'],
      ['out-of-range lng', '?q=abc&lat=1&lng=-200'],
      ['a bad more flag', '?q=abc&lat=1&lng=1&more=maybe'],
    ])('returns 400 for %s', async (_name, qs) => {
      const response = await request(BASE_URL)
        .get(`/api/v1/businesses/search${qs}`)
        .set(auth)
        .expect(400);
      expect(response.body.error).toBeDefined();
    });
  });

  test('finds a business by a case-insensitive part of its name, with distances', async () => {
    const [lat, lng] = [60, 60];
    const business = await insertBusiness('Routesearch Cafe');
    const location = await insertLocation(business, lat, lng);

    const response = await search('ROUTESEARCH', lat, lng).expect(200);

    expect(businessIds(response.body)).toEqual([business]);
    expect(response.body[0].locations).toEqual([
      expect.objectContaining({ id: location, address: 'x', lat, lng }),
    ]);
    expect(response.body[0].locations[0].distance_m).toBeLessThan(1);
  });

  test('orders businesses by their nearest location to the given point', async () => {
    const [lat, lng] = [61, 61];
    const far = await insertBusiness('Ordersearch Far');
    const near = await insertBusiness('Ordersearch Near');
    await insertLocation(far, lat + 0.03, lng); // ~3.3 km
    await insertLocation(near, lat + 0.001, lng); // ~110 m

    const response = await search('ordersearch', lat, lng).expect(200);

    expect(businessIds(response.body)).toEqual([near, far]);
  });

  test('a chain lists only its branches within 5 km, nearest first', async () => {
    const [lat, lng] = [62, 62];
    const chain = await insertBusiness('Radiussearch Chain');
    const second = await insertLocation(chain, lat + 0.02, lng);
    const first = await insertLocation(chain, lat + 0.001, lng);
    await insertLocation(chain, lat + 0.5, lng); // ~55 km

    const response = await search('radiussearch', lat, lng).expect(200);

    expect(response.body[0].locations.map((l: { id: string }) => l.id)).toEqual([first, second]);
  });

  test("another user's private business is hidden, the caller's own is shown", async () => {
    const [lat, lng] = [63, 63];
    const otherId = await insertOtherUser();

    const shared = await insertBusiness('Privsearch Shared'); // keeps the search local
    await insertLocation(shared, lat, lng);
    const theirs = await insertBusiness('Privsearch Theirs', otherId);
    await insertLocation(theirs, lat + 0.001, lng, { ownerId: otherId });
    const mine = await insertBusiness('Privsearch Mine', TEST_IDS.user1);
    await insertLocation(mine, lat + 0.002, lng, { ownerId: TEST_IDS.user1 });

    const response = await search('privsearch', lat, lng).expect(200);

    expect(businessIds(response.body).sort()).toEqual([shared, mine].sort());
  });

  test('leaves out soft-deleted businesses and locations', async () => {
    const [lat, lng] = [64, 64];
    const kept = await insertBusiness('Delsearch Kept');
    const keptLoc = await insertLocation(kept, lat, lng);
    await insertLocation(kept, lat + 0.001, lng, { deleted: true });
    const gone = await insertBusiness('Delsearch Gone');
    await insertLocation(gone, lat + 0.002, lng);
    await pool.query('UPDATE businesses SET deleted = true WHERE id = $1', [gone]);

    const response = await search('delsearch', lat, lng).expect(200);

    expect(businessIds(response.body)).toEqual([kept]);
    expect(response.body[0].locations.map((l: { id: string }) => l.id)).toEqual([keptLoc]);
  });

  test('treats % in the search as a literal character', async () => {
    const [lat, lng] = [65, 65];
    const literal = await insertBusiness('Pctsearch 100% Pure');
    const other = await insertBusiness('Pctsearch 1000 Pure');
    await insertLocation(literal, lat, lng);
    await insertLocation(other, lat + 0.001, lng);

    const response = await search('100%', lat, lng).expect(200);

    expect(businessIds(response.body)).toEqual([literal]);
  });
});

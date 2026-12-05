import request from 'supertest';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { authHeader } from '../helpers/auth';
import { insertOtherUser } from '../helpers/visibility';
import { cardStatusCheck } from '../../services/notification-eligibility/checks/cardStatus.check';
import { STAMP_CARD_STATUSES } from '../../models/stamp-card.model';
import { GIFT_CARD_STATUSES } from '../../models/gift-card.model';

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

const nearby = (lat: number, lng: number, extra = '') =>
  request(BASE_URL).get(`/api/v1/locations/nearby?lat=${lat}&lng=${lng}${extra}`).set(auth);

const ids = (body: { id: string }[]) => body.map((l) => l.id);

async function insertBusiness(ownerId: string | null = null) {
  const { rows } = await pool.query(
    `INSERT INTO businesses (name, type, source, owner_user_id)
     VALUES ('Nearby Test', 'cafe', $1, $2) RETURNING id`,
    [ownerId ? 'user' : 'osm', ownerId],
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

async function insertCard(
  kind: 'stamp' | 'gift',
  businessId: string,
  status: string,
  deleted = false,
) {
  if (kind === 'stamp') {
    await pool.query(
      `INSERT INTO stamp_cards (user_id, business_id, stamps_needed, status, deleted)
       VALUES ($1, $2, 10, $3, $4)`,
      [TEST_IDS.user1, businessId, status, deleted],
    );
  } else {
    await pool.query(
      `INSERT INTO gift_cards (user_id, business_id, currency, status, deleted)
       VALUES ($1, $2, 'CAD', $3, $4)`,
      [TEST_IDS.user1, businessId, status, deleted],
    );
  }
}

describe('GET /locations/nearby', () => {
  describe('request handling', () => {
    test('returns 401 without a token', async () => {
      await request(BASE_URL).get('/api/v1/locations/nearby?lat=1&lng=1').expect(401);
    });

    test('is routed to nearby, not parsed as a location id', async () => {
      const response = await request(BASE_URL)
        .get('/api/v1/locations/nearby')
        .set(auth)
        .expect(400);
      expect(response.body.error).toContain('lat'); // "Invalid ID format" would mean [id] matched
    });

    test.each([
      ['missing lng', '?lat=1'],
      ['non-numeric lat', '?lat=abc&lng=1'],
      ['out-of-range lat', '?lat=200&lng=1'],
      ['limit of 0', '?lat=1&lng=1&limit=0'],
      ['non-integer limit', '?lat=1&lng=1&limit=abc'],
    ])('returns 400 for %s', async (_name, qs) => {
      await request(BASE_URL).get(`/api/v1/locations/nearby${qs}`).set(auth).expect(400);
    });

    test('accepts an oversized limit (clamped server-side)', async () => {
      await nearby(49.2827, -123.1207, '&limit=500').expect(200);
    });
  });

  test('returns the seeded locations closest-first, with distances', async () => {
    const response = await nearby(49.2827, -123.1207).expect(200);

    expect(ids(response.body)).toEqual([TEST_IDS.location1, TEST_IDS.location2]);
    expect(response.body[0].distance_m).toBeLessThan(1);
    expect(response.body[1].distance_m).toBeGreaterThan(100);
    expect(response.body[1].distance_m).toBeLessThan(160);
  });

  test('respects limit', async () => {
    const response = await nearby(49.2827, -123.1207, '&limit=1').expect(200);
    expect(ids(response.body)).toEqual([TEST_IDS.location1]);
  });

  test('excludes a business the user has no card for', async () => {
    const [lat, lng] = [10, 10];
    const withCard = await insertBusiness();
    const withCardLoc = await insertLocation(withCard, lat, lng);
    await insertCard('stamp', withCard, 'active');
    const noCard = await insertBusiness();
    const noCardLoc = await insertLocation(noCard, lat, lng + 0.001);

    const response = await nearby(lat, lng).expect(200);

    expect(ids(response.body)).toContain(withCardLoc);
    expect(ids(response.body)).not.toContain(noCardLoc);
  });

  test("the visibility filter alone excludes another user's private location", async () => {
    const [lat, lng] = [20, 20];
    const otherId = await insertOtherUser();

    // user1 holds a card on the other user's private business, so only visibility can exclude it
    const privateBusiness = await insertBusiness(otherId);
    const privateLoc = await insertLocation(privateBusiness, lat, lng, { ownerId: otherId });
    await insertCard('stamp', privateBusiness, 'active');

    // control: user1's own private business is included
    const ownBusiness = await insertBusiness(TEST_IDS.user1);
    const ownLoc = await insertLocation(ownBusiness, lat, lng + 0.001, { ownerId: TEST_IDS.user1 });
    await insertCard('stamp', ownBusiness, 'active');

    const response = await nearby(lat, lng).expect(200);

    expect(ids(response.body)).toContain(ownLoc);
    expect(ids(response.body)).not.toContain(privateLoc);
  });

  test('the bounding box excludes a far-away location of the same business', async () => {
    const [lat, lng] = [30, 30];
    const business = await insertBusiness();
    const near = await insertLocation(business, lat, lng);
    const far = await insertLocation(business, lat + 0.5, lng); // ~55 km away
    await insertCard('gift', business, 'active');

    const response = await nearby(lat, lng).expect(200);

    expect(ids(response.body)).toContain(near);
    expect(ids(response.body)).not.toContain(far);
  });

  test('excludes soft-deleted cards and soft-deleted locations', async () => {
    const [lat, lng] = [40, 40];
    const deletedCardBusiness = await insertBusiness();
    const deletedCardLoc = await insertLocation(deletedCardBusiness, lat, lng);
    await insertCard('stamp', deletedCardBusiness, 'active', true);

    const deletedLocBusiness = await insertBusiness();
    const deletedLoc = await insertLocation(deletedLocBusiness, lat, lng + 0.001, {
      deleted: true,
    });
    await insertCard('stamp', deletedLocBusiness, 'active');

    const control = await insertBusiness();
    const controlLoc = await insertLocation(control, lat, lng + 0.002);
    await insertCard('stamp', control, 'active');

    const response = await nearby(lat, lng).expect(200);

    expect(ids(response.body)).toContain(controlLoc);
    expect(ids(response.body)).not.toContain(deletedCardLoc);
    expect(ids(response.body)).not.toContain(deletedLoc);
  });

  // Drift guard: nearby must agree with cardStatusCheck for every status that exists.
  test('includes exactly the card statuses that cardStatusCheck accepts', async () => {
    const [lat, lng] = [50, 50];
    const expected = new Set<string>();
    let i = 0;

    for (const status of STAMP_CARD_STATUSES) {
      const business = await insertBusiness();
      const location = await insertLocation(business, lat + i++ * 0.0005, lng);
      await insertCard('stamp', business, status);
      const verdict = cardStatusCheck.check(
        { type: 'stamp_card', card: { status } as any },
        {} as any,
        {} as any,
      );
      if (verdict.eligible) expected.add(location);
    }

    for (const status of GIFT_CARD_STATUSES) {
      const business = await insertBusiness();
      const location = await insertLocation(business, lat + i++ * 0.0005, lng);
      await insertCard('gift', business, status);
      const verdict = cardStatusCheck.check(
        { type: 'gift_card', card: { status } as any },
        {} as any,
        {} as any,
      );
      if (verdict.eligible) expected.add(location);
    }

    const response = await nearby(lat, lng, '&limit=100').expect(200);

    expect(expected.size).toBeGreaterThan(0);
    expect(new Set(ids(response.body))).toEqual(expected);
  });
});

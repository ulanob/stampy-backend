import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createBusinessDAO, createLocationDAO } from '../../dao';
import { toBoundingBox } from '../../services/geo';

beforeAll(async () => {
  await clearAll();
  await seed();
});

afterAll(async () => {
  await clearAll();
});

describe('business search — local query', () => {
  const businessDAO = createBusinessDAO(pool);
  const locationDAO = createLocationDAO(pool);

  const ORIGIN = { lat: 49.28, lng: -123.12 };
  const RADIUS = 5000;
  const box = toBoundingBox(ORIGIN.lat, ORIGIN.lng, RADIUS);

  // 0.001 degrees of latitude is about 111 m, so offsets below read as distances:
  // 0.001 ~ 111 m, 0.01 ~ 1.1 km, 0.03 ~ 3.3 km, 0.2 ~ 22 km (outside the radius)
  const anyViewer = () => crypto.randomUUID();

  async function addBusiness(name: string, owner: string | null = null) {
    return businessDAO.createBusiness({
      name,
      type: 'cafe',
      source: owner ? 'user' : 'osm',
      external_id: owner ? null : `test:${crypto.randomUUID()}`,
      owner_user_id: owner,
      imported_at: null,
    });
  }

  async function addLocation(
    businessId: string,
    dLat: number,
    owner: string | null = null,
    dLng = 0,
  ) {
    return locationDAO.createLocation({
      business_id: businessId,
      address: `offset ${dLat},${dLng}`,
      lat: ORIGIN.lat + dLat,
      lng: ORIGIN.lng + dLng,
      geofence_radius: 150,
      source: owner ? 'user' : 'osm',
      external_id: owner ? null : `test:${crypto.randomUUID()}`,
      owner_user_id: owner,
      imported_at: null,
    });
  }

  function search(term: string, viewer = anyViewer(), limit = 20) {
    return businessDAO.searchNearbyBusinessesByName(viewer, term, box, RADIUS, limit);
  }

  test('matches the name as a case-insensitive substring', async () => {
    const b = await addBusiness('Zorblax Coffee House');
    await addLocation(b.id, 0.001);

    for (const term of ['zorblax', 'ZORBLAX', 'blax coffee', 'House']) {
      const results = await search(term === 'House' ? 'zorblax coffee house' : term);
      expect(results.map((r) => r.business.id)).toEqual([b.id]);
    }
  });

  test('treats % and _ in the term literally', async () => {
    const pct = await addBusiness('Quuxo 100% Pure');
    const other = await addBusiness('Quuxo 1000 Pure');
    const under = await addBusiness('Snarf_Cafe');
    const space = await addBusiness('Snarf Cafe');
    for (const b of [pct, other, under, space]) await addLocation(b.id, 0.001);

    expect((await search('100%')).map((r) => r.business.id)).toEqual([pct.id]);
    expect((await search('snarf_cafe')).map((r) => r.business.id)).toEqual([under.id]);
  });

  test('orders businesses by their nearest location to the point', async () => {
    const far = await addBusiness('Wibble Far');
    const near = await addBusiness('Wibble Near');
    const mid = await addBusiness('Wibble Mid');
    await addLocation(far.id, 0.03);
    await addLocation(near.id, 0.001);
    await addLocation(mid.id, 0.01);

    const results = await search('wibble');

    expect(results.map((r) => r.business.id)).toEqual([near.id, mid.id, far.id]);
    expect(results[0].locations[0].distance_m).toBeGreaterThan(100);
    expect(results[0].locations[0].distance_m).toBeLessThan(125);
  });

  test("returns only a chain's branches inside the radius, nearest first", async () => {
    const chain = await addBusiness('Gronk Chain');
    const second = await addLocation(chain.id, 0.02);
    const first = await addLocation(chain.id, 0.001);
    await addLocation(chain.id, 0.2);

    const [result] = await search('gronk');

    expect(result.locations.map((l) => l.id)).toEqual([first.id, second.id]);
  });

  test('leaves out a branch in the corner of the bounding box that is beyond the radius', async () => {
    // inside the square box (4.4 km north, 3.6 km east) but about 5.7 km away
    const b = await addBusiness('Corner Cafe');
    const inside = await addLocation(b.id, 0.001);
    await addLocation(b.id, 0.04, null, 0.05);

    const [result] = await search('corner cafe');

    expect(result.locations.map((l) => l.id)).toEqual([inside.id]);
  });

  test('leaves out a business whose only branches are outside the radius', async () => {
    const b = await addBusiness('Plumb Far Away');
    await addLocation(b.id, 0.2);

    expect(await search('plumb far')).toEqual([]);
  });

  test('shows shared rows to everyone and a private row only to its owner', async () => {
    const shared = await addBusiness('Vorp Shared');
    const mine = await addBusiness('Vorp Mine', TEST_IDS.user1);
    await addLocation(shared.id, 0.001);
    await addLocation(mine.id, 0.002, TEST_IDS.user1);

    expect((await search('vorp', TEST_IDS.user1)).map((r) => r.business.id).sort()).toEqual(
      [shared.id, mine.id].sort(),
    );
    expect((await search('vorp', anyViewer())).map((r) => r.business.id)).toEqual([shared.id]);
  });

  test('hides a private business from other users even when its location row is shared', async () => {
    // the DB allows this combination, so the business check must stand on its own
    const mine = await addBusiness('Skree Private', TEST_IDS.user1);
    await addLocation(mine.id, 0.001);

    expect(await search('skree', anyViewer())).toEqual([]);
    expect((await search('skree', TEST_IDS.user1)).map((r) => r.business.id)).toEqual([mine.id]);
  });

  test('hides a private location of a shared business from other users', async () => {
    const shared = await addBusiness('Dunk Shared');
    await addLocation(shared.id, 0.002);
    const privateLoc = await addLocation(shared.id, 0.001, TEST_IDS.user1);

    const [forOwner] = await search('dunk', TEST_IDS.user1);
    const [forOthers] = await search('dunk', anyViewer());

    expect(forOwner.locations.map((l) => l.id)).toContain(privateLoc.id);
    expect(forOthers.locations.map((l) => l.id)).not.toContain(privateLoc.id);
  });

  test('leaves out soft-deleted businesses and locations', async () => {
    const gone = await addBusiness('Fwip Gone');
    const kept = await addBusiness('Fwip Kept');
    const partial = await addBusiness('Fwip Partial');
    await addLocation(gone.id, 0.001);
    await addLocation(kept.id, 0.002);
    const live = await addLocation(partial.id, 0.003);
    const removed = await addLocation(partial.id, 0.004);

    await businessDAO.deleteBusinessByID(gone.id);
    await locationDAO.deleteLocationByID(removed.id);

    const results = await search('fwip');

    expect(results.map((r) => r.business.id)).toEqual([kept.id, partial.id]);
    expect(results[1].locations.map((l) => l.id)).toEqual([live.id]);
  });

  test('returns only the nearest businesses up to the limit', async () => {
    const offsets = [0.035, 0.001, 0.02, 0.01, 0.03, 0.005];
    const made = [];
    for (const [i, dLat] of offsets.entries()) {
      const b = await addBusiness(`Blorp ${i}`);
      await addLocation(b.id, dLat);
      made.push({ id: b.id, dLat });
    }
    const nearestThree = [...made]
      .sort((a, b) => a.dLat - b.dLat)
      .slice(0, 3)
      .map((m) => m.id);

    const results = await search('blorp', anyViewer(), 3);

    expect(results.map((r) => r.business.id)).toEqual(nearestThree);
  });

  test('returns an empty list when nothing matches', async () => {
    expect(await search('nothing-has-this-name')).toEqual([]);
  });
});

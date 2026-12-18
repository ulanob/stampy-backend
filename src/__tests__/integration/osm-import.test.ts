import { seed, clearAll } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createBusinessDAO, createLocationDAO } from '../../dao';
import type { LocationDAO } from '../../dao';
import { createOsmImportService } from '../../services/osmImport.service';
import type { ImportedBusiness } from '../../services/location-source';

beforeAll(async () => {
  await clearAll();
  await seed();
});

afterAll(async () => {
  await clearAll();
});

describe('osm import — idempotent upsert', () => {
  const businessDAO = createBusinessDAO(pool);
  const locationDAO = createLocationDAO(pool);
  const service = createOsmImportService(businessDAO, locationDAO, pool);

  const anyViewer = () => crypto.randomUUID();
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  function place(id: number, overrides: Partial<ImportedBusiness['locations'][number]> = {}) {
    return {
      external_id: `node/${id}`,
      address: `${id} Main St, Vancouver`,
      lat: 49.28,
      lng: -123.12,
      ...overrides,
    };
  }

  function business(
    external_id: string,
    locations: ImportedBusiness['locations'],
    overrides: Partial<ImportedBusiness> = {},
  ): ImportedBusiness {
    return { external_id, name: 'Starbucks', type: 'cafe', locations, ...overrides };
  }

  async function count(table: 'businesses' | 'locations', externalIdLike: string) {
    const result = await pool.query(
      `SELECT COUNT(*)::int AS n FROM ${table} WHERE source = 'osm' AND external_id LIKE $1`,
      [externalIdLike],
    );
    return result.rows[0].n as number;
  }

  test('inserts a shared osm business and its locations', async () => {
    const [result] = await service.importBusinesses([
      business('wikidata:Q900001', [place(9000101), place(9000102)]),
    ]);

    expect(result.business).toEqual(
      expect.objectContaining({
        source: 'osm',
        owner_user_id: null,
        external_id: 'wikidata:Q900001',
        name: 'Starbucks',
        type: 'cafe',
        deleted: false,
      }),
    );
    expect(result.business.imported_at).toBeInstanceOf(Date);

    expect(result.locations).toHaveLength(2);
    for (const loc of result.locations) {
      expect(loc).toEqual(
        expect.objectContaining({
          business_id: result.business.id,
          source: 'osm',
          owner_user_id: null,
          geofence_radius: 150,
        }),
      );
      expect(loc.imported_at).toBeInstanceOf(Date);
    }
  });

  test('imported rows are visible to any user', async () => {
    const [result] = await service.importBusinesses([
      business('wikidata:Q900002', [place(9000201)]),
    ]);

    expect(await businessDAO.getBusinessByID(result.business.id, anyViewer())).not.toBeNull();
    expect(await locationDAO.getLocationByID(result.locations[0].id, anyViewer())).not.toBeNull();
  });

  test('importing the same results again creates nothing new', async () => {
    const input = [business('wikidata:Q900003', [place(9000301), place(9000302)])];

    const [first] = await service.importBusinesses(input);
    const [second] = await service.importBusinesses(input);

    expect(second.business.id).toBe(first.business.id);
    expect(second.locations.map((l) => l.id).sort()).toEqual(
      first.locations.map((l) => l.id).sort(),
    );
    expect(await count('businesses', 'wikidata:Q900003')).toBe(1);
    expect(await count('locations', 'node/90003%')).toBe(2);
  });

  test("a later search adds new branches to the chain's existing business", async () => {
    const [first] = await service.importBusinesses([
      business('wikidata:Q900004', [place(9000401), place(9000402)]),
    ]);
    const [second] = await service.importBusinesses([
      business('wikidata:Q900004', [place(9000402), place(9000403)]),
    ]);

    expect(second.business.id).toBe(first.business.id);
    expect(await count('locations', 'node/90004%')).toBe(3);
  });

  test('a chain keeps the name and type it was first imported with', async () => {
    await service.importBusinesses([
      business('wikidata:Q900005', [place(9000501)], { name: 'Starbucks', type: 'cafe' }),
    ]);
    const [again] = await service.importBusinesses([
      business('wikidata:Q900005', [place(9000501)], { name: 'Starbucks Reserve', type: 'retail' }),
    ]);

    expect(again.business.name).toBe('Starbucks');
    expect(again.business.type).toBe('cafe');
  });

  test('an independent business follows OSM when its name and type change', async () => {
    await service.importBusinesses([
      business('osm:node/9000601', [place(9000601)], { name: 'Mom and Pop Coffee', type: 'cafe' }),
    ]);
    const [again] = await service.importBusinesses([
      business('osm:node/9000601', [place(9000601)], {
        name: 'Mom and Pop Ice Cream',
        type: 'restaurant',
      }),
    ]);

    expect(again.business.name).toBe('Mom and Pop Ice Cream');
    expect(again.business.type).toBe('restaurant');
  });

  test('a location takes the latest address and coordinates but keeps its geofence radius', async () => {
    const [first] = await service.importBusinesses([
      business('wikidata:Q900007', [place(9000701)]),
    ]);
    await pool.query('UPDATE locations SET geofence_radius = 300 WHERE id = $1', [
      first.locations[0].id,
    ]);

    const [again] = await service.importBusinesses([
      business('wikidata:Q900007', [
        place(9000701, { address: '99 New St, Vancouver', lat: 49.5, lng: -123.5 }),
      ]),
    ]);

    expect(again.locations[0]).toEqual(
      expect.objectContaining({
        id: first.locations[0].id,
        address: '99 New St, Vancouver',
        lat: 49.5,
        lng: -123.5,
        geofence_radius: 300,
      }),
    );
  });

  test('re-importing refreshes imported_at', async () => {
    const input = [business('wikidata:Q900008', [place(9000801)])];
    const [first] = await service.importBusinesses(input);
    await sleep(20);
    const [again] = await service.importBusinesses(input);

    expect(again.business.imported_at!.getTime()).toBeGreaterThan(
      first.business.imported_at!.getTime(),
    );
    expect(again.locations[0].imported_at!.getTime()).toBeGreaterThan(
      first.locations[0].imported_at!.getTime(),
    );
  });

  test('a location stays with the business it was first imported under', async () => {
    // e.g. a place that gains a brand tag in OSM after it was imported as an independent
    const [asIndependent] = await service.importBusinesses([
      business('osm:node/9000901', [place(9000901)]),
    ]);
    const [asChain] = await service.importBusinesses([
      business('wikidata:Q900009', [place(9000901)]),
    ]);

    expect(asChain.locations[0].business_id).toBe(asIndependent.business.id);
    expect(asChain.locations[0].business_id).not.toBe(asChain.business.id);
  });

  test('a soft-deleted business stays deleted and is not imported into again', async () => {
    const [first] = await service.importBusinesses([
      business('wikidata:Q900010', [place(9001001)]),
    ]);
    await businessDAO.deleteBusinessByID(first.business.id);

    const result = await service.importBusinesses([
      business('wikidata:Q900010', [place(9001001), place(9001002)]),
    ]);

    expect(result).toEqual([]);
    const stored = await businessDAO.getBusinessByID(first.business.id, anyViewer(), true);
    expect(stored?.deleted).toBe(true);
    expect(await count('locations', 'node/90010%')).toBe(1);
  });

  test('a soft-deleted location stays deleted and is left out of the result', async () => {
    const [first] = await service.importBusinesses([
      business('wikidata:Q900011', [place(9001101), place(9001102)]),
    ]);
    const removed = first.locations.find((l) => l.external_id === 'node/9001101')!;
    await locationDAO.deleteLocationByID(removed.id);

    const [again] = await service.importBusinesses([
      business('wikidata:Q900011', [place(9001101), place(9001102)]),
    ]);

    expect(again.locations.map((l) => l.external_id)).toEqual(['node/9001102']);
    const stored = await locationDAO.getLocationByID(removed.id, anyViewer(), true);
    expect(stored?.deleted).toBe(true);
  });

  test('rolls back the business and earlier locations when a later upsert fails', async () => {
    let calls = 0;
    const brokenLocationDAO: LocationDAO = {
      ...locationDAO,
      upsertImportedLocation: async (fields, executor) => {
        calls += 1;
        if (calls === 2) throw new Error('forced failure');
        return locationDAO.upsertImportedLocation(fields, executor);
      },
    };
    const brokenService = createOsmImportService(businessDAO, brokenLocationDAO, pool);

    await expect(
      brokenService.importBusinesses([
        business('wikidata:Q900012', [place(9001201), place(9001202), place(9001203)]),
      ]),
    ).rejects.toThrow('forced failure');

    expect(await count('businesses', 'wikidata:Q900012')).toBe(0);
    expect(await count('locations', 'node/90012%')).toBe(0);
  });
});

import { seed, clearAll } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createBusinessDAO, createLocationDAO } from '../../dao';
import { createOsmImportService } from '../../services/osmImport.service';
import { createBusinessSearchService } from '../../services/businessSearch.service';
import { LocationSourceUnavailableError } from '../../utils/validators';
import type { ImportedBusiness } from '../../services/location-source';
import { createFakeLocationSource } from '../helpers/fakeLocationSource';

beforeAll(async () => {
  await clearAll();
  await seed();
});

afterAll(async () => {
  await clearAll();
});

// The whole search flow on a real database, with a fake place source so
// nothing here can reach the network.
describe('business search — OSM fallback end to end', () => {
  const businessDAO = createBusinessDAO(pool);
  const locationDAO = createLocationDAO(pool);
  const osmImportService = createOsmImportService(businessDAO, locationDAO, pool);

  const ORIGIN = { lat: 49.28, lng: -123.12 };
  const viewerA = crypto.randomUUID();
  const viewerB = crypto.randomUUID();

  function chain(key: string, name: string, offsets: number[]): ImportedBusiness {
    return {
      external_id: key,
      name,
      type: 'cafe',
      locations: offsets.map((dLat, i) => ({
        external_id: `node/${key.replace(/\D/g, '')}${i}`,
        address: `${i} Flow St, Vancouver`,
        lat: ORIGIN.lat + dLat,
        lng: ORIGIN.lng,
      })),
    };
  }

  function setup(found: ImportedBusiness[], options: { failWith?: Error } = {}) {
    const source = createFakeLocationSource(found, options);
    const service = createBusinessSearchService(businessDAO, osmImportService, source);
    return { source, service };
  }

  async function countBusinesses(externalId: string) {
    const result = await pool.query(
      "SELECT COUNT(*)::int AS n FROM businesses WHERE source = 'osm' AND external_id = $1",
      [externalId],
    );
    return result.rows[0].n as number;
  }

  test('a search with no local match asks OSM, imports, and returns what it found nearest first', async () => {
    const { service, source } = setup([
      chain('wikidata:Q910001', 'Flowbucks Coffee', [0.01, 0.001]),
    ]);

    const results = await service.searchBusinesses(viewerA, { q: 'flowbucks', ...ORIGIN });

    expect(source.calls).toHaveLength(1);
    expect(results).toHaveLength(1);
    expect(results[0].business).toEqual(
      expect.objectContaining({
        external_id: 'wikidata:Q910001',
        source: 'osm',
        owner_user_id: null,
      }),
    );
    const distances = results[0].locations.map((l) => l.distance_m);
    expect(distances).toHaveLength(2);
    expect(distances[0]).toBeLessThan(distances[1]);
    expect(distances[0]).toBeGreaterThan(100);
    expect(distances[0]).toBeLessThan(125);
  });

  test('the next user searching the same area is answered locally', async () => {
    const found = [chain('wikidata:Q910002', 'Flowbucks Tea', [0.001])];
    await setup(found).service.searchBusinesses(viewerA, { q: 'flowbucks tea', ...ORIGIN });

    const { service, source } = setup(found);
    const results = await service.searchBusinesses(viewerB, { q: 'flowbucks tea', ...ORIGIN });

    expect(source.calls).toHaveLength(0);
    expect(results.map((r) => r.business.external_id)).toEqual(['wikidata:Q910002']);
  });

  test('asking for more re-queries OSM without creating duplicates', async () => {
    const found = [chain('wikidata:Q910003', 'Flowbucks Juice', [0.001, 0.002])];
    const first = await setup(found).service.searchBusinesses(viewerA, {
      q: 'flowbucks juice',
      ...ORIGIN,
    });

    const { service, source } = setup(found);
    const again = await service.searchBusinesses(viewerA, {
      q: 'flowbucks juice',
      ...ORIGIN,
      more: true,
    });

    expect(source.calls).toHaveLength(1);
    expect(again[0].business.id).toBe(first[0].business.id);
    expect(again[0].locations).toHaveLength(2);
    expect(await countBusinesses('wikidata:Q910003')).toBe(1);
  });

  test('asking for more adds branches OSM newly returns to the same business', async () => {
    await setup([chain('wikidata:Q910004', 'Flowbucks Bakery', [0.001])]).service.searchBusinesses(
      viewerA,
      {
        q: 'flowbucks bakery',
        ...ORIGIN,
      },
    );

    const [result] = await setup([
      chain('wikidata:Q910004', 'Flowbucks Bakery', [0.001, 0.002, 0.003]),
    ]).service.searchBusinesses(viewerA, { q: 'flowbucks bakery', ...ORIGIN, more: true });

    expect(result.locations).toHaveLength(3);
    expect(await countBusinesses('wikidata:Q910004')).toBe(1);
  });

  test('an OSM failure throws and imports nothing', async () => {
    const { service } = setup([chain('wikidata:Q910005', 'Flowbucks Failing', [0.001])], {
      failWith: new LocationSourceUnavailableError(),
    });

    await expect(
      service.searchBusinesses(viewerA, { q: 'flowbucks failing', ...ORIGIN }),
    ).rejects.toThrow(LocationSourceUnavailableError);
    expect(await countBusinesses('wikidata:Q910005')).toBe(0);
  });

  test('a business removed on purpose does not come back when OSM returns it again', async () => {
    const found = [chain('wikidata:Q910006', 'Flowbucks Removed', [0.001])];
    const [first] = await setup(found).service.searchBusinesses(viewerA, {
      q: 'flowbucks removed',
      ...ORIGIN,
    });
    await businessDAO.deleteBusinessByID(first.business.id);

    const { service, source } = setup(found);
    const results = await service.searchBusinesses(viewerA, { q: 'flowbucks removed', ...ORIGIN });

    expect(source.calls).toHaveLength(1);
    expect(results).toEqual([]);
    expect(await countBusinesses('wikidata:Q910006')).toBe(1);
  });

  test('a search OSM cannot answer returns an empty list', async () => {
    const { service } = setup([]);
    expect(await service.searchBusinesses(viewerA, { q: 'flowbucks nothing', ...ORIGIN })).toEqual(
      [],
    );
  });
});

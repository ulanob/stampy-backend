import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { createOsmImportService } from '../../../services/osmImport.service';
import type { BusinessDAO, LocationDAO } from '../../../dao';
import type { ImportedBusiness } from '../../../services/location-source';

describe('osmImportService.importBusinesses', () => {
  let mockClient: Partial<PoolClient>;
  let mockPool: Partial<Pool>;
  let businessDAO: BusinessDAO;
  let locationDAO: LocationDAO;

  const chain: ImportedBusiness = {
    external_id: 'wikidata:Q37158',
    name: 'Starbucks',
    type: 'cafe',
    locations: [
      { external_id: 'node/1', address: '1 Main St, Vancouver', lat: 49.1, lng: -123.1 },
      { external_id: 'node/2', address: '2 Main St, Vancouver', lat: 49.2, lng: -123.2 },
    ],
  };

  const independent: ImportedBusiness = {
    external_id: 'osm:node/9',
    name: "Joe's Cafe",
    type: 'cafe',
    locations: [{ external_id: 'node/9', address: '9 Elm Rd, Vancouver', lat: 49.3, lng: -123.3 }],
  };

  beforeEach(() => {
    mockClient = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
    mockPool = { connect: vi.fn().mockResolvedValue(mockClient) };

    businessDAO = {
      upsertImportedBusiness: vi.fn(async (fields) => ({
        id: `business-for-${fields.external_id}`,
        deleted: false,
      })),
    } as unknown as BusinessDAO;

    locationDAO = {
      upsertImportedLocation: vi.fn(async (fields) => ({
        id: `location-for-${fields.external_id}`,
        business_id: fields.business_id,
        deleted: false,
      })),
    } as unknown as LocationDAO;
  });

  function service() {
    return createOsmImportService(businessDAO, locationDAO, mockPool as Pool);
  }

  it("lets an independent business follow OSM's name and type, but not a chain", async () => {
    await service().importBusinesses([chain, independent]);

    const calls = (businessDAO.upsertImportedBusiness as any).mock.calls;
    expect(calls[0][0].external_id).toBe('wikidata:Q37158');
    expect(calls[0][1]).toEqual({ overwriteIdentity: false });
    expect(calls[1][0].external_id).toBe('osm:node/9');
    expect(calls[1][1]).toEqual({ overwriteIdentity: true });
  });

  it('upserts every location under the business that was returned', async () => {
    const [result] = await service().importBusinesses([chain]);

    expect(result.business.id).toBe('business-for-wikidata:Q37158');
    expect(result.locations.map((l) => l.id)).toEqual([
      'location-for-node/1',
      'location-for-node/2',
    ]);

    const calls = (locationDAO.upsertImportedLocation as any).mock.calls;
    expect(calls[0][0]).toEqual({
      business_id: 'business-for-wikidata:Q37158',
      external_id: 'node/1',
      address: '1 Main St, Vancouver',
      lat: 49.1,
      lng: -123.1,
    });
  });

  it('runs everything on one transaction client', async () => {
    await service().importBusinesses([chain]);

    expect(mockPool.connect).toHaveBeenCalledTimes(1);
    for (const call of (businessDAO.upsertImportedBusiness as any).mock.calls) {
      expect(call[2]).toBe(mockClient);
    }
    for (const call of (locationDAO.upsertImportedLocation as any).mock.calls) {
      expect(call[1]).toBe(mockClient);
    }
  });

  it('uses a passed-in executor instead of opening its own transaction', async () => {
    const external = { query: vi.fn() } as unknown as PoolClient;
    await service().importBusinesses([chain], external);

    expect(mockPool.connect).not.toHaveBeenCalled();
    expect((businessDAO.upsertImportedBusiness as any).mock.calls[0][2]).toBe(external);
  });

  it('does nothing, and opens no transaction, for an empty list', async () => {
    expect(await service().importBusinesses([])).toEqual([]);
    expect(mockPool.connect).not.toHaveBeenCalled();
  });

  it('skips a soft-deleted business and its locations, and leaves it out of the result', async () => {
    (businessDAO.upsertImportedBusiness as any).mockImplementation(async (fields: any) => ({
      id: `business-for-${fields.external_id}`,
      deleted: fields.external_id === 'wikidata:Q37158',
    }));

    const result = await service().importBusinesses([chain, independent]);

    expect(result.map((r) => r.business.id)).toEqual(['business-for-osm:node/9']);
    const upserted = (locationDAO.upsertImportedLocation as any).mock.calls.map(
      (c: any) => c[0].external_id,
    );
    expect(upserted).toEqual(['node/9']);
  });

  it('leaves soft-deleted locations out of the result', async () => {
    (locationDAO.upsertImportedLocation as any).mockImplementation(async (fields: any) => ({
      id: `location-for-${fields.external_id}`,
      business_id: fields.business_id,
      deleted: fields.external_id === 'node/1',
    }));

    const [result] = await service().importBusinesses([chain]);

    expect(result.locations.map((l) => l.id)).toEqual(['location-for-node/2']);
  });
});

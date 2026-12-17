import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  BUSINESS_SEARCH_LIMIT,
  BUSINESS_SEARCH_RADIUS_METERS,
  createBusinessSearchService,
} from '../../services/businessSearch.service';
import type { BusinessDAO, BusinessSearchResult } from '../../dao';
import type { OsmImportService } from '../../services/osmImport.service';
import type { ImportedBusiness } from '../../services/location-source';
import { LocationSourceUnavailableError } from '../../utils/validators';
import { ValidationError, InvalidUUIDError } from '../../utils/validators';
import { createFakeLocationSource } from '../helpers/fakeLocationSource';

describe('businessSearchService.searchBusinesses', () => {
  let businessDAO: BusinessDAO;
  let osmImportService: OsmImportService;

  const viewerId = 'a1b2c3d4-0000-0000-0000-000000000005';
  const near = { lat: 49.2827, lng: -123.1207 };

  const hit = (id: string): BusinessSearchResult =>
    ({ business: { id, name: 'Starbucks' }, locations: [] }) as unknown as BusinessSearchResult;

  const osmStarbucks: ImportedBusiness = {
    external_id: 'wikidata:Q37158',
    name: 'Starbucks',
    type: 'cafe',
    locations: [{ external_id: 'node/1', address: '1 Main St', lat: 49.28, lng: -123.12 }],
  };

  beforeEach(() => {
    businessDAO = {
      searchNearbyBusinessesByName: vi.fn().mockResolvedValue([]),
    } as unknown as BusinessDAO;
    osmImportService = { importBusinesses: vi.fn().mockResolvedValue([]) };
  });

  function service(source = createFakeLocationSource()) {
    return { source, svc: createBusinessSearchService(businessDAO, osmImportService, source) };
  }

  describe('validation', () => {
    it('rejects a malformed viewer id', async () => {
      await expect(
        service().svc.searchBusinesses('nope', { q: 'Starbucks', ...near }),
      ).rejects.toThrow(InvalidUUIDError);
    });

    it.each([undefined, '', '   ', 'a', ' a '])(
      'rejects a missing or too-short q (%j)',
      async (q) => {
        const { svc, source } = service();
        await expect(svc.searchBusinesses(viewerId, { q: q as any, ...near })).rejects.toThrow(
          ValidationError,
        );
        expect(businessDAO.searchNearbyBusinessesByName).not.toHaveBeenCalled();
        expect(source.calls).toHaveLength(0);
      },
    );

    it('rejects a q over the maximum length', async () => {
      await expect(
        service().svc.searchBusinesses(viewerId, { q: 'x'.repeat(101), ...near }),
      ).rejects.toThrow(ValidationError);
    });

    it.each([
      [{ lat: NaN, lng: 0 }],
      [{ lat: '49' as any, lng: 0 }],
      [{ lat: 0, lng: Infinity }],
      [{ lat: 91, lng: 0 }],
      [{ lat: 0, lng: -181 }],
    ])('rejects bad coordinates (%j)', async (coords) => {
      await expect(
        service().svc.searchBusinesses(viewerId, { q: 'Starbucks', ...coords }),
      ).rejects.toThrow(ValidationError);
    });

    it('accepts coordinates of 0', async () => {
      await service().svc.searchBusinesses(viewerId, { q: 'Starbucks', lat: 0, lng: 0 });
      expect(businessDAO.searchNearbyBusinessesByName).toHaveBeenCalled();
    });
  });

  it('searches locally with the cleaned term, the box and the shared limits', async () => {
    await service().svc.searchBusinesses(viewerId, { q: '  Tim   Hortons ', ...near });

    const [viewer, term, box, radius, limit] = (businessDAO.searchNearbyBusinessesByName as any)
      .mock.calls[0];
    expect(viewer).toBe(viewerId);
    expect(term).toBe('Tim Hortons');
    expect(box).toEqual(expect.objectContaining({ lat: near.lat, lng: near.lng }));
    expect(radius).toBe(BUSINESS_SEARCH_RADIUS_METERS);
    expect(limit).toBe(BUSINESS_SEARCH_LIMIT);
  });

  it('returns local matches without touching OSM', async () => {
    (businessDAO.searchNearbyBusinessesByName as any).mockResolvedValue([hit('b1')]);
    const { svc, source } = service();

    expect(await svc.searchBusinesses(viewerId, { q: 'Starbucks', ...near })).toEqual([hit('b1')]);
    expect(source.calls).toHaveLength(0);
    expect(osmImportService.importBusinesses).not.toHaveBeenCalled();
  });

  it('asks OSM when nothing matches locally, imports, and reads back through the local query', async () => {
    (businessDAO.searchNearbyBusinessesByName as any)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([hit('imported')]);
    const { svc, source } = service(createFakeLocationSource([osmStarbucks]));

    const result = await svc.searchBusinesses(viewerId, { q: 'Starbucks', ...near });

    expect(source.calls).toEqual([
      { query: 'Starbucks', near, radiusMeters: BUSINESS_SEARCH_RADIUS_METERS },
    ]);
    expect(osmImportService.importBusinesses).toHaveBeenCalledWith([osmStarbucks]);
    expect(businessDAO.searchNearbyBusinessesByName).toHaveBeenCalledTimes(2);
    expect(result).toEqual([hit('imported')]);
  });

  it('asks OSM even when there are local matches if the client wants more', async () => {
    (businessDAO.searchNearbyBusinessesByName as any)
      .mockResolvedValueOnce([hit('local')])
      .mockResolvedValueOnce([hit('local'), hit('imported')]);
    const { svc, source } = service(createFakeLocationSource([osmStarbucks]));

    const result = await svc.searchBusinesses(viewerId, { q: 'Starbucks', ...near, more: true });

    expect(source.calls).toHaveLength(1);
    expect(result).toEqual([hit('local'), hit('imported')]);
  });

  it('returns the local result and imports nothing when OSM finds nothing', async () => {
    (businessDAO.searchNearbyBusinessesByName as any).mockResolvedValue([hit('local')]);
    const { svc } = service(createFakeLocationSource([]));

    const result = await svc.searchBusinesses(viewerId, { q: 'zzqxjv', ...near, more: true });

    expect(result).toEqual([hit('local')]);
    expect(osmImportService.importBusinesses).not.toHaveBeenCalled();
    expect(businessDAO.searchNearbyBusinessesByName).toHaveBeenCalledTimes(1);
  });

  it('surfaces an OSM failure instead of hiding it behind local results', async () => {
    (businessDAO.searchNearbyBusinessesByName as any).mockResolvedValue([hit('local')]);
    const { svc } = service(
      createFakeLocationSource([], { failWith: new LocationSourceUnavailableError() }),
    );

    await expect(
      svc.searchBusinesses(viewerId, { q: 'Starbucks', ...near, more: true }),
    ).rejects.toThrow(LocationSourceUnavailableError);
    expect(osmImportService.importBusinesses).not.toHaveBeenCalled();
  });
});

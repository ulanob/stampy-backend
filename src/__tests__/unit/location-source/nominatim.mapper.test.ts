import { describe, it, expect } from 'vitest';
import {
  groupPlacesIntoBusinesses,
  mapNominatimHit,
  mapNominatimHits,
  type NominatimHit,
} from '../../../services/location-source';
import { VALID_TYPES } from '../../../models/business.model';
import starbucksJson from '../../fixtures/nominatim/starbucks.json';
import parallelJson from '../../fixtures/nominatim/49th-parallel.json';
import emptyJson from '../../fixtures/nominatim/empty.json';

const starbucks = starbucksJson as unknown as NominatimHit[];
const parallel = parallelJson as unknown as NominatimHit[];
const empty = emptyJson as unknown as NominatimHit[];

function hit(overrides: Partial<NominatimHit> = {}): NominatimHit {
  return {
    osm_type: 'node',
    osm_id: 1,
    lat: '49.28',
    lon: '-123.12',
    category: 'amenity',
    type: 'cafe',
    name: "Joe's Cafe",
    display_name: "Joe's Cafe, Main Street, Vancouver, Canada",
    address: { house_number: '10', road: 'Main Street', city: 'Vancouver' },
    extratags: null,
    ...overrides,
  };
}

describe('mapNominatimHit on recorded responses', () => {
  it('maps a chain hit that has no house number', () => {
    expect(mapNominatimHit(starbucks[0])).toEqual({
      osm_id: 'node/1382083106',
      name: 'Starbucks',
      lat: 49.2710107,
      lng: -123.0877506,
      address: 'Terminal Avenue, Vancouver',
      type: 'cafe',
      brand_wikidata: 'Q37158',
    });
  });

  it('puts the house number before the road', () => {
    expect(mapNominatimHit(starbucks[1])?.address).toBe('999 Canada Place, Vancouver');
  });

  it("prefixes the element type, so a way and a node can't collide", () => {
    expect(mapNominatimHit(parallel[0])?.osm_id).toBe('way/292351765');
    expect(mapNominatimHit(parallel[1])?.osm_id).toBe('node/12594475946');
  });

  it("uses each branch's own city in its address", () => {
    expect(mapNominatimHit(parallel[0])?.address).toBe('2902 Main Street, Vancouver');
    expect(mapNominatimHit(parallel[1])?.address).toBe('93 Lonsdale Avenue, North Vancouver');
  });
});

describe('mapNominatimHits on recorded responses', () => {
  it('returns nothing for an empty response', () => {
    expect(mapNominatimHits(empty)).toEqual([]);
  });

  it('produces well-formed places for every hit in the Starbucks response', () => {
    const places = mapNominatimHits(starbucks);

    expect(places.length).toBeGreaterThan(0);
    for (const p of places) {
      expect(p.name).not.toBe('');
      expect(p.address).not.toBe('');
      expect(p.osm_id).toMatch(/^(node|way|relation)\/\d+$/);
      expect(Number.isFinite(p.lat) && Number.isFinite(p.lng)).toBe(true);
      expect(VALID_TYPES).toContain(p.type);
    }
  });

  it('groups Starbucks branches into one wikidata business', () => {
    const businesses = groupPlacesIntoBusinesses(mapNominatimHits(starbucks));
    const chain = businesses.find((b) => b.external_id === 'wikidata:Q37158');

    expect(chain).toBeDefined();
    expect(chain!.locations.length).toBeGreaterThanOrEqual(2);
  });

  it('groups branches in different cities into one business', () => {
    const businesses = groupPlacesIntoBusinesses(mapNominatimHits(parallel));

    expect(businesses).toHaveLength(1);
    expect(businesses[0].external_id).toBe('wikidata:Q104844785');
    expect(businesses[0].name).toBe('49th Parallel Coffee Roasters');
    expect(businesses[0].locations).toHaveLength(2);
  });
});

describe('mapNominatimHit edge cases', () => {
  it('reads no wikidata when extratags is null or lacks the key', () => {
    expect(mapNominatimHit(hit({ extratags: null }))?.brand_wikidata).toBeNull();
    expect(mapNominatimHit(hit({ extratags: { phone: '1' } }))?.brand_wikidata).toBeNull();
  });

  it('makes a place without wikidata its own one-location business', () => {
    const [business] = groupPlacesIntoBusinesses(mapNominatimHits([hit({ osm_id: 99 })]));

    expect(business.external_id).toBe('osm:node/99');
    expect(business.locations).toHaveLength(1);
  });

  it('falls back to town, then village, when there is no city', () => {
    const town = hit({ address: { road: 'Main Street', town: 'Squamish' } });
    const village = hit({ address: { road: 'Main Street', village: 'Lions Bay' } });

    expect(mapNominatimHit(town)?.address).toBe('Main Street, Squamish');
    expect(mapNominatimHit(village)?.address).toBe('Main Street, Lions Bay');
  });

  it('uses just the street when no locality is known', () => {
    const h = hit({ address: { house_number: '5', road: 'Elm Road' } });
    expect(mapNominatimHit(h)?.address).toBe('5 Elm Road');
  });

  it('falls back to the display name when there is no street', () => {
    const h = hit({
      address: { city: 'Vancouver' },
      display_name: 'Pacific Centre, Vancouver, Canada',
    });
    expect(mapNominatimHit(h)?.address).toBe('Pacific Centre, Vancouver, Canada');
  });

  it('drops hits without a usable name', () => {
    expect(mapNominatimHit(hit({ name: undefined }))).toBeNull();
    expect(mapNominatimHit(hit({ name: '   ' }))).toBeNull();
  });

  it('collapses whitespace in the name', () => {
    expect(mapNominatimHit(hit({ name: "  Joe's   Cafe " }))?.name).toBe("Joe's Cafe");
  });

  it.each(['highway', 'place', 'boundary', 'building', 'natural'])(
    'drops a hit in the non-place category %s',
    (category) => {
      expect(mapNominatimHit(hit({ category }))).toBeNull();
    },
  );

  it('drops a hit with no category', () => {
    expect(mapNominatimHit(hit({ category: undefined }))).toBeNull();
  });

  it.each([
    [{ lat: '' }, 'empty lat'],
    [{ lon: 'abc' }, 'non-numeric lon'],
    [{ osm_type: 'planet' }, 'unknown osm_type'],
    [{ osm_id: 1.5 }, 'non-integer osm_id'],
  ] as [Partial<NominatimHit>, string][])('drops a malformed hit (%j: %s)', (overrides) => {
    expect(mapNominatimHit(hit(overrides))).toBeNull();
  });

  it.each([
    ['amenity', 'cafe', 'cafe'],
    ['amenity', 'restaurant', 'restaurant'],
    ['amenity', 'fast_food', 'restaurant'],
    ['amenity', 'pub', 'restaurant'],
    ['shop', 'books', 'retail'],
    ['shop', 'supermarket', 'retail'],
    ['amenity', 'bank', 'other'],
    ['office', 'company', 'other'],
    ['leisure', 'fitness_centre', 'other'],
  ])('maps %s=%s to %s', (category, type, expected) => {
    expect(mapNominatimHit(hit({ category, type }))?.type).toBe(expected);
  });

  it('drops non-places from a mixed response and keeps the rest', () => {
    const places = mapNominatimHits([
      hit({ osm_id: 1 }),
      hit({ osm_id: 2, category: 'highway', type: 'residential', name: 'Starbucks Way' }),
      hit({ osm_id: 3 }),
    ]);

    expect(places.map((p) => p.osm_id)).toEqual(['node/1', 'node/3']);
  });
});

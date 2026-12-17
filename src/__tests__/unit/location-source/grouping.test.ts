import { describe, it, expect } from 'vitest';
import {
  businessKey,
  groupPlacesIntoBusinesses,
  isIndependentBusinessKey,
  type OsmPlace,
} from '../../../services/location-source';

function place(overrides: Partial<OsmPlace> = {}): OsmPlace {
  return {
    osm_id: 'node/1',
    name: 'Starbucks',
    lat: 49.28,
    lng: -123.12,
    address: '1 Main St',
    type: 'cafe',
    brand_wikidata: null,
    ...overrides,
  };
}

describe('businessKey', () => {
  it('uses the wikidata id when the place has one', () => {
    expect(businessKey({ osm_id: 'node/1', brand_wikidata: 'Q37158' })).toBe('wikidata:Q37158');
  });

  it('trims whitespace around the wikidata id', () => {
    expect(businessKey({ osm_id: 'node/1', brand_wikidata: ' Q37158 ' })).toBe('wikidata:Q37158');
  });

  it('falls back to the OSM element id when there is no wikidata', () => {
    expect(businessKey({ osm_id: 'way/42', brand_wikidata: null })).toBe('osm:way/42');
  });

  it.each(['', 'Q', 'q37158', 'Q1;Q2', 'Starbucks', '37158'])(
    'treats malformed wikidata %j as absent',
    (value) => {
      expect(businessKey({ osm_id: 'node/7', brand_wikidata: value })).toBe('osm:node/7');
    },
  );
});

describe('groupPlacesIntoBusinesses', () => {
  it('returns an empty list for no places', () => {
    expect(groupPlacesIntoBusinesses([])).toEqual([]);
  });

  it("groups a chain's branches into one business with many locations", () => {
    const result = groupPlacesIntoBusinesses([
      place({ osm_id: 'node/1', brand_wikidata: 'Q37158' }),
      place({ osm_id: 'node/2', brand_wikidata: 'Q37158' }),
      place({ osm_id: 'way/3', brand_wikidata: 'Q37158' }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].external_id).toBe('wikidata:Q37158');
    expect(result[0].locations.map((l) => l.external_id)).toEqual(['node/1', 'node/2', 'way/3']);
  });

  it('keeps different chains apart', () => {
    const result = groupPlacesIntoBusinesses([
      place({ osm_id: 'node/1', name: 'Starbucks', brand_wikidata: 'Q37158' }),
      place({ osm_id: 'node/2', name: 'Tim Hortons', brand_wikidata: 'Q175106' }),
    ]);

    expect(result.map((b) => b.external_id)).toEqual(['wikidata:Q37158', 'wikidata:Q175106']);
  });

  it('makes each place without wikidata its own business, even with the same name', () => {
    const result = groupPlacesIntoBusinesses([
      place({ osm_id: 'node/10', name: "Joe's Cafe" }),
      place({ osm_id: 'node/11', name: "Joe's Cafe" }),
    ]);

    expect(result.map((b) => b.external_id)).toEqual(['osm:node/10', 'osm:node/11']);
    expect(result.every((b) => b.locations.length === 1)).toBe(true);
  });

  it("preserves the provider's ranking for businesses", () => {
    const result = groupPlacesIntoBusinesses([
      place({ osm_id: 'node/1', brand_wikidata: 'Q2' }),
      place({ osm_id: 'node/2', brand_wikidata: 'Q1' }),
      place({ osm_id: 'node/3', brand_wikidata: 'Q2' }),
    ]);

    expect(result.map((b) => b.external_id)).toEqual(['wikidata:Q2', 'wikidata:Q1']);
  });

  it('names a chain after its most common name', () => {
    const result = groupPlacesIntoBusinesses([
      place({ osm_id: 'node/1', name: 'Starbucks Reserve', brand_wikidata: 'Q37158' }),
      place({ osm_id: 'node/2', name: 'Starbucks', brand_wikidata: 'Q37158' }),
      place({ osm_id: 'node/3', name: 'Starbucks', brand_wikidata: 'Q37158' }),
    ]);

    expect(result[0].name).toBe('Starbucks');
  });

  it('breaks a name tie by first seen', () => {
    const result = groupPlacesIntoBusinesses([
      place({ osm_id: 'node/1', name: 'Starbucks Reserve', brand_wikidata: 'Q37158' }),
      place({ osm_id: 'node/2', name: 'Starbucks', brand_wikidata: 'Q37158' }),
    ]);

    expect(result[0].name).toBe('Starbucks Reserve');
  });

  it('uses the most common type for the business', () => {
    const result = groupPlacesIntoBusinesses([
      place({ osm_id: 'node/1', type: 'retail', brand_wikidata: 'Q9' }),
      place({ osm_id: 'node/2', type: 'cafe', brand_wikidata: 'Q9' }),
      place({ osm_id: 'node/3', type: 'cafe', brand_wikidata: 'Q9' }),
    ]);

    expect(result[0].type).toBe('cafe');
  });

  it('keeps one location when the provider returns the same element twice', () => {
    const result = groupPlacesIntoBusinesses([
      place({ osm_id: 'node/1', brand_wikidata: 'Q37158' }),
      place({ osm_id: 'node/1', brand_wikidata: 'Q37158' }),
    ]);

    expect(result[0].locations).toHaveLength(1);
  });

  it('carries address and coordinates onto the location', () => {
    const [business] = groupPlacesIntoBusinesses([
      place({ osm_id: 'node/5', address: '3492 Cambie Street', lat: 49.254, lng: -123.115 }),
    ]);

    expect(business.locations[0]).toEqual({
      external_id: 'node/5',
      address: '3492 Cambie Street',
      lat: 49.254,
      lng: -123.115,
    });
  });
});

describe('isIndependentBusinessKey', () => {
  it('is true for the key of a place without a brand', () => {
    expect(isIndependentBusinessKey(businessKey({ osm_id: 'node/1', brand_wikidata: null }))).toBe(
      true,
    );
  });

  it("is false for a chain's wikidata key", () => {
    expect(
      isIndependentBusinessKey(businessKey({ osm_id: 'node/1', brand_wikidata: 'Q37158' })),
    ).toBe(false);
  });
});

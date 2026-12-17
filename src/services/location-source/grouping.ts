import { ImportedBusiness, ImportedLocation, OsmPlace } from './types';

// OSM wikidata ids look like Q37158. Anything else (empty, "Q1;Q2", "q1")
// is treated as absent rather than trusted as a key.
const WIKIDATA_ID = /^Q\d+$/;

/**
 * The business `external_id` for a place: chains share one key through
 * `brand:wikidata`; a place without one is its own one-location business.
 * The prefixes keep the two key types from colliding in the unique
 * `(source, external_id)` index.
 */
export function businessKey(place: Pick<OsmPlace, 'osm_id' | 'brand_wikidata'>): string {
  const qid = place.brand_wikidata?.trim();
  return qid && WIKIDATA_ID.test(qid) ? `wikidata:${qid}` : `osm:${place.osm_id}`;
}

// Most frequent value; on a tie the first one seen wins.
function mostCommon<T>(values: T[]): T {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);

  let best = values[0];
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Groups places into businesses by `businessKey`. Businesses and their
 * locations keep first-seen order, so the provider's ranking survives.
 */
export function groupPlacesIntoBusinesses(places: OsmPlace[]): ImportedBusiness[] {
  const groups = new Map<string, OsmPlace[]>();
  for (const place of places) {
    const key = businessKey(place);
    const group = groups.get(key);
    if (group) group.push(place);
    else groups.set(key, [place]);
  }

  return [...groups].map(([external_id, group]) => {
    // a provider can return the same element twice; one location per osm_id
    const locations = new Map<string, ImportedLocation>();
    for (const place of group) {
      if (!locations.has(place.osm_id)) {
        locations.set(place.osm_id, {
          external_id: place.osm_id,
          address: place.address,
          lat: place.lat,
          lng: place.lng,
        });
      }
    }

    return {
      external_id,
      name: mostCommon(group.map((p) => p.name)),
      type: mostCommon(group.map((p) => p.type)),
      locations: [...locations.values()],
    };
  });
}

export function isIndependentBusinessKey(key: string): boolean {
  return key.startsWith('osm:');
}

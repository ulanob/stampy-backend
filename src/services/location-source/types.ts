import { BusinessType } from '../../models/business.model';

export type GeoPoint = { lat: number; lng: number };

/**
 * One place, already normalised by a source implementation. Provider JSON
 * (Nominatim today) never leaks past the source; everything downstream
 * works with this shape.
 */
export interface OsmPlace {
  osm_id: string; // OSM element, e.g. "node/883782277"
  name: string;
  lat: number;
  lng: number;
  address: string; // locations.address is NOT NULL, so the source must always produce one
  type: BusinessType;
  brand_wikidata: string | null; // the `brand:wikidata` tag, if present
}

export interface ImportedLocation {
  external_id: string; // locations.external_id, e.g. "node/883782277"
  address: string;
  lat: number;
  lng: number;
}

export interface ImportedBusiness {
  external_id: string; // businesses.external_id: "wikidata:Q37158" or "osm:node/123"
  name: string;
  type: BusinessType;
  locations: ImportedLocation[];
}

/**
 * Finds businesses (with their nearby locations) matching a name.
 *
 * Contract:
 * - Results are ranked as the provider ranked them; do not re-sort.
 * - Upstream failure throws. Never return an empty or partial list to hide
 *   an error, or a 429 would look like "no results".
 * - Never called per keystroke (no autocomplete), and never reached from
 *   tests: tests use the fake in src/__tests__/helpers.
 */
export interface LocationSource {
  searchPlaces(query: string, near: GeoPoint, radiusMeters: number): Promise<ImportedBusiness[]>;
}

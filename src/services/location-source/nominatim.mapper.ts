import { BusinessType } from '../../models/business.model';
import { OsmPlace } from './types';

/** The parts of a Nominatim `jsonv2` search hit that we read. */
export interface NominatimHit {
  osm_type: string;
  osm_id: number;
  lat: string;
  lon: string;
  name?: string;
  category?: string;
  type?: string;
  display_name?: string;
  address?: Record<string, string>;
  extratags?: Record<string, string> | null;
}

// A name search can also return streets, neighbourhoods and boundaries.
// Only these categories are places a card can belong to.
const POI_CATEGORIES = new Set([
  'amenity',
  'shop',
  'office',
  'leisure',
  'tourism',
  'craft',
  'healthcare',
]);

const OSM_TYPES = new Set(['node', 'way', 'relation']);

const RESTAURANT_AMENITIES = new Set([
  'restaurant',
  'fast_food',
  'food_court',
  'pub',
  'bar',
  'ice_cream',
  'biergarten',
]);

function mapType(category: string, type: string | undefined): BusinessType {
  if (category === 'amenity' && type === 'cafe') return 'cafe';
  if (category === 'amenity' && type && RESTAURANT_AMENITIES.has(type)) return 'restaurant';
  if (category === 'shop') return 'retail';
  return 'other';
}

// "999 Canada Place, Vancouver". Without a street the locality alone says
// nothing, so fall back to Nominatim's full display name.
function buildAddress(hit: NominatimHit, name: string): string {
  const a = hit.address ?? {};
  const street = [a.house_number, a.road].filter(Boolean).join(' ');
  const locality = a.city ?? a.town ?? a.village ?? a.hamlet ?? a.suburb;

  if (street) return locality ? `${street}, ${locality}` : street;
  return hit.display_name?.trim() || name;
}

/** Null when the hit isn't a usable place (not a POI, unnamed, malformed). */
export function mapNominatimHit(hit: NominatimHit): OsmPlace | null {
  const name = hit.name?.replace(/\s+/g, ' ').trim();
  if (!name) return null;

  if (!hit.category || !POI_CATEGORIES.has(hit.category)) return null;
  if (!OSM_TYPES.has(hit.osm_type) || !Number.isInteger(hit.osm_id)) return null;

  const lat = Number.parseFloat(hit.lat);
  const lng = Number.parseFloat(hit.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  return {
    osm_id: `${hit.osm_type}/${hit.osm_id}`,
    name,
    lat,
    lng,
    address: buildAddress(hit, name),
    type: mapType(hit.category, hit.type),
    brand_wikidata: hit.extratags?.['brand:wikidata'] ?? null,
  };
}

export function mapNominatimHits(hits: NominatimHit[]): OsmPlace[] {
  return hits.flatMap((hit) => mapNominatimHit(hit) ?? []);
}

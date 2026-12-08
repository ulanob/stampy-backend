import type { NearbyBox } from '../dao/location.dao';

const METERS_PER_DEGREE_LAT = 111320;

// radius -> degrees; longitude degrees shrink with latitude.
// The floor on cos() only avoids dividing by ~0 at the poles.
export function toBoundingBox(lat: number, lng: number, radiusMeters: number): NearbyBox {
  const latDelta = radiusMeters / METERS_PER_DEGREE_LAT;
  const cosLat = Math.max(Math.cos((lat * Math.PI) / 180), 0.01);
  const lngDelta = radiusMeters / (METERS_PER_DEGREE_LAT * cosLat);
  return { lat, lng, latDelta, lngDelta };
}

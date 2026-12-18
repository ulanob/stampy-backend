import { toBoundingBox } from '../geo';
import { LocationSourceUnavailableError } from '../../utils/validators';
import { groupPlacesIntoBusinesses } from './grouping';
import { NominatimConfig } from './nominatim.config';
import { mapNominatimHits, NominatimHit } from './nominatim.mapper';
import { createRateLimiter, RateLimiter } from './rateLimiter';
import { ImportedBusiness, LocationSource } from './types';

const SEARCH_LIMIT = 40; // Nominatim's maximum per request
const REQUEST_TIMEOUT_MS = 10_000;

export interface NominatimDeps {
  fetch?: typeof fetch;
  limiter?: RateLimiter;
  timeoutMs?: number;
}

/**
 * LocationSource backed by the Nominatim search API. Server-side only, one
 * request per user search (never per keystroke). Any upstream problem throws
 * LocationSourceUnavailableError, with no retry. Caching results is the
 * caller's job (our own database), not this class's.
 */
export function createNominatimSource(
  config: NominatimConfig,
  deps: NominatimDeps = {},
): LocationSource {
  const doFetch = deps.fetch ?? ((url, init) => fetch(url, init));
  const limiter = deps.limiter ?? createRateLimiter();
  const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS;

  return {
    async searchPlaces(query, near, radiusMeters): Promise<ImportedBusiness[]> {
      const q = query.trim().replace(/\s+/g, ' ');
      if (!q) return [];

      const box = toBoundingBox(near.lat, near.lng, radiusMeters);
      const params = new URLSearchParams({
        q,
        format: 'jsonv2',
        limit: String(SEARCH_LIMIT),
        addressdetails: '1',
        extratags: '1',
        'accept-language': 'en',
        bounded: '1',
        // left, top, right, bottom
        viewbox: [
          near.lng - box.lngDelta,
          near.lat + box.latDelta,
          near.lng + box.lngDelta,
          near.lat - box.latDelta,
        ].join(','),
      });

      await limiter.wait();

      let response: Response;
      try {
        response = await doFetch(`${config.baseUrl}/search?${params}`, {
          headers: { 'User-Agent': config.userAgent },
          signal: AbortSignal.timeout(timeoutMs),
          cache: 'no-store', // keep Next's fetch cache out of it; we cache in our own database
        });
      } catch {
        throw new LocationSourceUnavailableError();
      }

      if (!response.ok) {
        throw new LocationSourceUnavailableError(
          `Location search is temporarily unavailable (upstream ${response.status})`,
        );
      }

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new LocationSourceUnavailableError();
      }

      // an error page or an object with an "error" key must not look like "no results"
      if (!Array.isArray(body)) throw new LocationSourceUnavailableError();

      return groupPlacesIntoBusinesses(mapNominatimHits(body as NominatimHit[]));
    },
  };
}

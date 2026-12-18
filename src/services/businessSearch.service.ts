import { BusinessDAO, BusinessSearchResult } from '../dao';
import { ValidationError, validateUUID } from '../utils/validators';
import { toBoundingBox } from './geo';
import { validateCoordinates } from './helpers.service';
import { LocationSource } from './location-source';
import { OsmImportService } from './osmImport.service';

// Same 5 km as the nearby endpoint's search radius.
export const BUSINESS_SEARCH_RADIUS_METERS = 5000;
export const BUSINESS_SEARCH_LIMIT = 20;
export const SEARCH_TERM_MIN_LENGTH = 2;
export const SEARCH_TERM_MAX_LENGTH = 100;

// q, lat and lng are optional in the type because they arrive straight from a
// query string; a missing one is reported as a ValidationError below.
export type BusinessSearchParams = {
  q?: string;
  lat?: number;
  lng?: number;
  // ask OSM even when our own database already has matches
  more?: boolean;
};

export type BusinessSearchService = {
  searchBusinesses(viewerId: string, params: BusinessSearchParams): Promise<BusinessSearchResult[]>;
};

/**
 * Name search near a point. Our own database answers first (shared OSM rows
 * and the viewer's private rows); OSM is only asked when that comes back
 * empty or the client explicitly wants more. What OSM returns is imported
 * and then read back through the same query, so ordering, visibility and
 * soft-deletes are decided in one place. An OSM failure is not hidden behind
 * the local results: it surfaces as LocationSourceUnavailableError.
 */
export function createBusinessSearchService(
  businessDAO: BusinessDAO,
  osmImportService: OsmImportService,
  locationSource: LocationSource,
): BusinessSearchService {
  return {
    async searchBusinesses(viewerId, params): Promise<BusinessSearchResult[]> {
      validateUUID(viewerId);

      if (typeof params.q !== 'string') throw new ValidationError('q is required');
      const term = params.q.trim().replace(/\s+/g, ' ');
      if (term.length < SEARCH_TERM_MIN_LENGTH || term.length > SEARCH_TERM_MAX_LENGTH) {
        throw new ValidationError(
          `q must be between ${SEARCH_TERM_MIN_LENGTH} and ${SEARCH_TERM_MAX_LENGTH} characters`,
        );
      }

      const { lat, lng } = params;
      if (
        typeof lat !== 'number' ||
        typeof lng !== 'number' ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng)
      ) {
        throw new ValidationError('lat and lng must be numbers');
      }
      validateCoordinates(lat, lng);

      const box = toBoundingBox(lat, lng, BUSINESS_SEARCH_RADIUS_METERS);
      const searchLocal = () =>
        businessDAO.searchNearbyBusinessesByName(
          viewerId,
          term,
          box,
          BUSINESS_SEARCH_RADIUS_METERS,
          BUSINESS_SEARCH_LIMIT,
        );

      const local = await searchLocal();
      if (local.length > 0 && !params.more) return local;

      const found = await locationSource.searchPlaces(
        term,
        { lat, lng },
        BUSINESS_SEARCH_RADIUS_METERS,
      );
      if (found.length === 0) return local;

      await osmImportService.importBusinesses(found);
      return searchLocal();
    },
  };
}

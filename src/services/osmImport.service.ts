import { Pool } from 'pg';
import { BusinessDAO, LocationDAO } from '../dao';
import { Executor } from '../dao/types';
import { withTransaction } from '../lib/db';
import { Business } from '../models/business.model';
import { Location } from '../models/location.model';
import { ImportedBusiness, isIndependentBusinessKey } from './location-source';

export type ImportedBusinessResult = { business: Business; locations: Location[] };

export type OsmImportService = {
  importBusinesses(
    imported: ImportedBusiness[],
    executor?: Executor,
  ): Promise<ImportedBusinessResult[]>;
};

/**
 * Stores businesses found by a LocationSource as shared `osm` rows. Idempotent
 * on (source, external_id): importing the same results again changes nothing
 * but refreshes `imported_at`.
 *
 * - Chain businesses keep their first name and type; independents follow OSM.
 * - Locations take the latest address and coordinates, and keep their own
 *   geofence_radius and their business.
 * - A soft-deleted business or location stays deleted and is left out of the
 *   result, so a place removed on purpose never comes back through search.
 */
export function createOsmImportService(
  businessDAO: BusinessDAO,
  locationDAO: LocationDAO,
  pool: Pool,
): OsmImportService {
  return {
    async importBusinesses(imported, executor?): Promise<ImportedBusinessResult[]> {
      if (imported.length === 0) return [];

      const run = async (client: Executor): Promise<ImportedBusinessResult[]> => {
        const results: ImportedBusinessResult[] = [];

        for (const item of imported) {
          const business = await businessDAO.upsertImportedBusiness(
            { external_id: item.external_id, name: item.name, type: item.type },
            { overwriteIdentity: isIndependentBusinessKey(item.external_id) },
            client,
          );
          if (business.deleted) continue;

          const locations: Location[] = [];
          for (const loc of item.locations) {
            const location = await locationDAO.upsertImportedLocation(
              {
                business_id: business.id,
                external_id: loc.external_id,
                address: loc.address,
                lat: loc.lat,
                lng: loc.lng,
              },
              client,
            );
            if (!location.deleted) locations.push(location);
          }

          results.push({ business, locations });
        }

        return results;
      };

      return executor ? run(executor) : withTransaction(pool, run);
    },
  };
}

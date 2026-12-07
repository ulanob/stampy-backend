import { BusinessDAO, LocationDAO } from '../dao';
import { Executor } from '../dao/types';
import { Business } from '../models/business.model';
import { Location } from '../models/location.model';
import {
  ConflictError,
  validateBusinessType,
  validateUUID,
  ValidationError,
} from '../utils/validators';
import {
  normalizeBusinessName,
  requireFields,
  validateCoordinates,
  validatePositiveNumber,
} from './helpers.service';
import { toBoundingBox } from './geo';

export const DUPLICATE_RADIUS_METERS = 100;
// mirrors the locations.geofence_radius column default
export const DEFAULT_GEOFENCE_RADIUS_METERS = 150;

export type NewBusinessInput = {
  name: string;
  type: Business['type'];
  address: string;
  lat: number;
  lng: number;
  geofence_radius?: number;
};

export type PrivateBusinessService = {
  createPrivateBusinessWithLocation(
    viewerId: string,
    input: NewBusinessInput,
    executor: Executor,
  ): Promise<{ business: Business; location: Location }>;
};

export function createPrivateBusinessService(
  businessDAO: BusinessDAO,
  locationDAO: LocationDAO,
): PrivateBusinessService {
  return {
    async createPrivateBusinessWithLocation(viewerId, input, executor) {
      validateUUID(viewerId);
      requireFields(input, ['name', 'type', 'address', 'lat', 'lng']);

      if (typeof input.name !== 'string' || typeof input.address !== 'string') {
        throw new ValidationError('name and address must be strings');
      }
      const name = input.name.trim().replace(/\s+/g, ' ');
      const address = input.address.trim();
      if (!name || !address) {
        throw new ValidationError('name and address cannot be blank');
      }

      validateBusinessType(input.type);

      if (
        typeof input.lat !== 'number' ||
        typeof input.lng !== 'number' ||
        !Number.isFinite(input.lat) ||
        !Number.isFinite(input.lng)
      ) {
        throw new ValidationError('lat and lng must be numbers');
      }
      validateCoordinates(input.lat, input.lng);

      const geofenceRadius = input.geofence_radius ?? DEFAULT_GEOFENCE_RADIUS_METERS;
      validatePositiveNumber(geofenceRadius, 'geofence_radius');

      // duplicate guard: same normalized name within 100 m of a business the viewer can see
      const duplicate = await businessDAO.findNearbyBusinessByName(
        viewerId,
        normalizeBusinessName(name),
        toBoundingBox(input.lat, input.lng, DUPLICATE_RADIUS_METERS),
        DUPLICATE_RADIUS_METERS,
        executor,
      );
      if (duplicate) {
        throw new ConflictError('A business with this name already exists nearby', {
          existing_business: duplicate.business,
          existing_location_id: duplicate.location_id,
        });
      }

      const business = await businessDAO.createBusiness(
        {
          name,
          type: input.type,
          source: 'user',
          external_id: null,
          owner_user_id: viewerId,
          imported_at: null,
        },
        executor,
      );

      const location = await locationDAO.createLocation(
        {
          business_id: business.id,
          address,
          lat: input.lat,
          lng: input.lng,
          geofence_radius: geofenceRadius,
          source: 'user',
          external_id: null,
          owner_user_id: viewerId,
          imported_at: null,
        },
        executor,
      );

      return { business, location };
    },
  };
}

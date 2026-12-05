import { BusinessDAO, LocationDAO } from '../dao';
import {
  Location,
  CreateLocationInput,
  UpdateLocationInput,
  NearbyLocation,
} from '../models/location.model';
import {
  VALID_GIFT_CARD_STATUSES,
  VALID_STAMP_CARD_STATUSES,
} from './notification-eligibility/checks/cardStatus.check';
import { NotFoundError, validateUUID, ValidationError } from '../utils/validators';
import {
  assertExists,
  requireFields,
  validateCoordinates,
  validateProvenance,
  validateRadius,
} from './helpers.service';

const DEFAULT_NEARBY_LIMIT = 20;
const MAX_NEARBY_LIMIT = 100;
const NEARBY_RADIUS_METERS = 5000;
const METERS_PER_DEGREE_LAT = 111320;

export type NearbyQuery = { lat?: number; lng?: number; limit?: number };

export type LocationService = {
  createLocation(fields: CreateLocationInput, viewerId: string): Promise<Location>;
  getAllLocations(viewerId: string, includeDeleted?: boolean): Promise<Location[]>;
  getLocationByID(id: string, viewerId: string, includeDeleted?: boolean): Promise<Location>;
  getLocationsByBusinessID(
    business_id: string,
    viewerId: string,
    includeDeleted?: boolean,
  ): Promise<Location[]>;
  updateLocationByID(id: string, updates: UpdateLocationInput): Promise<Location>;
  deleteLocationByID(id: string, viewerId: string): Promise<void>;
  getNearbyLocations(viewerId: string, query: NearbyQuery): Promise<NearbyLocation[]>;
};

export function createLocationService(
  locationDAO: LocationDAO,
  businessDAO: BusinessDAO,
): LocationService {
  return {
    async createLocation(fields: CreateLocationInput, viewerId: string): Promise<Location> {
      // check required fields
      requireFields(fields, ['address', 'business_id', 'geofence_radius', 'lat', 'lng', 'source']);

      validateProvenance(fields);
      validateUUID(fields.business_id);
      validateUUID(viewerId);
      validateCoordinates(fields.lat, fields.lng);
      validateRadius(fields.geofence_radius);

      await assertExists(
        () => businessDAO.getBusinessByID(fields.business_id, viewerId),
        'Business not found',
      );

      return await locationDAO.createLocation(fields);
    },

    async getLocationByID(
      id: string,
      viewerId: string,
      includeDeleted: boolean = false,
    ): Promise<Location> {
      validateUUID(id);
      validateUUID(viewerId);

      const fetchedLocation = await locationDAO.getLocationByID(id, viewerId, includeDeleted);

      if (!fetchedLocation) {
        throw new NotFoundError('Could not find location');
      }

      return fetchedLocation;
    },

    async getLocationsByBusinessID(
      business_id: string,
      viewerId: string,
      includeDeleted: boolean = false,
    ): Promise<Location[]> {
      validateUUID(business_id);
      validateUUID(viewerId);

      await assertExists(
        () => businessDAO.getBusinessByID(business_id, viewerId),
        'Business not found',
      );

      const fetchedLocations = await locationDAO.getLocationsByBusinessID(
        business_id,
        viewerId,
        includeDeleted,
      );

      return fetchedLocations;
    },

    async getAllLocations(viewerId: string, includeDeleted: boolean = false): Promise<Location[]> {
      validateUUID(viewerId);

      return locationDAO.getAllLocations(viewerId, includeDeleted);
    },

    async updateLocationByID(id: string, updates: UpdateLocationInput): Promise<Location> {
      validateUUID(id);

      // check if there are updates
      if (Object.keys(updates).length === 0) {
        throw new ValidationError('No fields to update');
      }

      if (updates.lat !== undefined || updates.lng !== undefined) {
        validateCoordinates(updates.lat!, updates.lng!);
      }

      if (updates.geofence_radius !== undefined) {
        validateRadius(updates.geofence_radius);
      }

      const updatedLocation = await locationDAO.updateLocationByID(id, updates);

      if (!updatedLocation) {
        throw new NotFoundError('Could not find location to update');
      }

      return updatedLocation;
    },

    async deleteLocationByID(id: string, viewerId: string): Promise<void> {
      validateUUID(id);
      validateUUID(viewerId);

      const fetchedLocation = await locationDAO.getLocationByID(id, viewerId, true);
      if (!fetchedLocation) {
        throw new NotFoundError('Could not find location to delete');
      }

      if (fetchedLocation.deleted) {
        throw new ValidationError('Location already deleted');
      }

      await locationDAO.deleteLocationByID(id);
    },
    async getNearbyLocations(viewerId: string, query: NearbyQuery): Promise<NearbyLocation[]> {
      validateUUID(viewerId);
      requireFields(query, ['lat', 'lng']);

      const lat = query.lat as number;
      const lng = query.lng as number;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        throw new ValidationError('lat and lng must be numbers');
      }
      validateCoordinates(lat, lng);

      let limit = DEFAULT_NEARBY_LIMIT;
      if (query.limit !== undefined) {
        if (!Number.isInteger(query.limit) || query.limit < 1) {
          throw new ValidationError('limit must be a positive integer');
        }
        limit = Math.min(query.limit, MAX_NEARBY_LIMIT);
      }

      // radius -> degrees; longitude degrees shrink with latitude.
      // The floor on cos() only avoids dividing by ~0 at the poles (otherwise ignored).
      const latDelta = NEARBY_RADIUS_METERS / METERS_PER_DEGREE_LAT;
      const cosLat = Math.max(Math.cos((lat * Math.PI) / 180), 0.01);
      const lngDelta = NEARBY_RADIUS_METERS / (METERS_PER_DEGREE_LAT * cosLat);

      return locationDAO.getNearbyLocations(viewerId, { lat, lng, latDelta, lngDelta }, limit, {
        stampStatuses: VALID_STAMP_CARD_STATUSES,
        giftStatuses: VALID_GIFT_CARD_STATUSES,
      });
    },
  };
}

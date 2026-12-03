import { BusinessDAO, LocationDAO } from '../dao';
import { Location, CreateLocationInput, UpdateLocationInput } from '../models/location.model';
import { NotFoundError, validateUUID, ValidationError } from '../utils/validators';
import {
  assertExists,
  requireFields,
  validateCoordinates,
  validateProvenance,
  validateRadius,
} from './helpers.service';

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

      if (fetchedLocations.length <= 0) {
        throw new NotFoundError('Could not find locations');
      }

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
  };
}

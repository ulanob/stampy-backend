import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createLocationService } from '../../services/location.service';
import type { LocationDAO, BusinessDAO } from '../../dao';
import { NotFoundError, ValidationError, InvalidUUIDError } from '../../utils/validators';

describe('locationService', () => {
  let locationDAO: LocationDAO;
  let businessDAO: BusinessDAO;

  const validLocationId = 'b1b2c3d4-0000-0000-0000-000000000001';
  const validBusinessId = 'a1b2c3d4-0000-0000-0000-000000000001';
  const viewerId = 'a1b2c3d4-0000-0000-0000-000000000005';

  const baseLocation = {
    id: validLocationId,
    business_id: validBusinessId,
    address: '123 Main St',
    lat: 49.2827,
    lng: -123.1207,
    geofence_radius: 100,
    deleted: false,
  };

  const baseBusiness = {
    id: validBusinessId,
    name: 'Test Business 1',
    type: 'cafe' as const,
    deleted: false,
  };

  beforeEach(() => {
    locationDAO = {
      createLocation: vi.fn().mockResolvedValue(baseLocation),
      getAllLocations: vi.fn().mockResolvedValue([baseLocation]),
      getLocationByID: vi.fn().mockResolvedValue(baseLocation),
      getLocationsByBusinessID: vi.fn().mockResolvedValue([baseLocation]),
      updateLocationByID: vi.fn().mockResolvedValue(baseLocation),
      deleteLocationByID: vi.fn().mockResolvedValue(undefined),
      getNearbyLocations: vi.fn().mockResolvedValue([]),
    } as unknown as LocationDAO;

    businessDAO = {
      getBusinessByID: vi.fn().mockResolvedValue(baseBusiness),
    } as unknown as BusinessDAO;
  });

  function service() {
    return createLocationService(locationDAO, businessDAO);
  }

  describe('createLocation', () => {
    const validFields = {
      business_id: validBusinessId,
      address: '123 Main St',
      lat: 49.2827,
      lng: -123.1207,
      geofence_radius: 100,
      source: 'osm' as const,
      external_id: null,
      owner_user_id: null,
      imported_at: null,
    };

    it('creates a location with valid fields', async () => {
      const result = await service().createLocation(validFields, viewerId);
      expect(result).toEqual(baseLocation);
      expect(businessDAO.getBusinessByID).toHaveBeenCalledWith(validBusinessId, viewerId);
      expect(locationDAO.createLocation).toHaveBeenCalled();
    });

    it('throws ValidationError when address is missing', async () => {
      const { address, ...rest } = validFields;
      await expect(service().createLocation(rest as any, viewerId)).rejects.toThrow(
        ValidationError,
      );
      expect(locationDAO.createLocation).not.toHaveBeenCalled();
    });

    it('throws ValidationError when business_id is missing', async () => {
      const { business_id, ...rest } = validFields;
      await expect(service().createLocation(rest as any, viewerId)).rejects.toThrow(
        ValidationError,
      );
      expect(locationDAO.createLocation).not.toHaveBeenCalled();
    });

    it('throws InvalidUUIDError when business_id is not a valid UUID', async () => {
      await expect(
        service().createLocation({ ...validFields, business_id: 'not-a-uuid' }, viewerId),
      ).rejects.toThrow(InvalidUUIDError);
      expect(businessDAO.getBusinessByID).not.toHaveBeenCalled();
      expect(locationDAO.createLocation).not.toHaveBeenCalled();
    });

    it('throws InvalidUUIDError when viewerId is not a valid UUID', async () => {
      await expect(service().createLocation(validFields, 'nope')).rejects.toThrow(InvalidUUIDError);
      expect(businessDAO.getBusinessByID).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the business doesn't exist or isn't visible", async () => {
      (businessDAO.getBusinessByID as any).mockResolvedValue(null);
      await expect(service().createLocation(validFields, viewerId)).rejects.toThrow(NotFoundError);
      expect(locationDAO.createLocation).not.toHaveBeenCalled();
    });

    it('throws ValidationError for an out-of-range lat', async () => {
      await expect(
        service().createLocation({ ...validFields, lat: 200 }, viewerId),
      ).rejects.toThrow(ValidationError);
      expect(locationDAO.createLocation).not.toHaveBeenCalled();
    });

    it('throws ValidationError for an out-of-range lng', async () => {
      await expect(
        service().createLocation({ ...validFields, lng: -200 }, viewerId),
      ).rejects.toThrow(ValidationError);
      expect(locationDAO.createLocation).not.toHaveBeenCalled();
    });

    it('throws ValidationError for a zero geofence_radius', async () => {
      await expect(
        service().createLocation({ ...validFields, geofence_radius: 0 }, viewerId),
      ).rejects.toThrow(ValidationError);
      expect(locationDAO.createLocation).not.toHaveBeenCalled();
    });

    it('throws ValidationError for a negative geofence_radius', async () => {
      await expect(
        service().createLocation({ ...validFields, geofence_radius: -5 }, viewerId),
      ).rejects.toThrow(ValidationError);
      expect(locationDAO.createLocation).not.toHaveBeenCalled();
    });

    it('accepts lat/lng of 0', async () => {
      await service().createLocation({ ...validFields, lat: 0, lng: 0 }, viewerId);
      expect(locationDAO.createLocation).toHaveBeenCalled();
    });

    it('throws ValidationError when a user location has no owner', async () => {
      await expect(
        service().createLocation({ ...validFields, source: 'user' } as any, viewerId),
      ).rejects.toThrow('user rows require owner_user_id');
      expect(locationDAO.createLocation).not.toHaveBeenCalled();
    });

    it('throws ValidationError when an osm location has an owner', async () => {
      await expect(
        service().createLocation({ ...validFields, owner_user_id: viewerId } as any, viewerId),
      ).rejects.toThrow('osm rows cannot have an owner');
      expect(locationDAO.createLocation).not.toHaveBeenCalled();
    });

    it('throws ValidationError for an unknown source', async () => {
      await expect(
        service().createLocation({ ...validFields, source: 'banana' } as any, viewerId),
      ).rejects.toThrow('Invalid source');
      expect(locationDAO.createLocation).not.toHaveBeenCalled();
    });
  });

  describe('getAllLocations', () => {
    it('returns all locations visible to the viewer', async () => {
      const result = await service().getAllLocations(viewerId);
      expect(result).toEqual([baseLocation]);
      expect(locationDAO.getAllLocations).toHaveBeenCalledWith(viewerId, false);
    });

    it('throws InvalidUUIDError for a malformed viewerId', async () => {
      await expect(service().getAllLocations('nope')).rejects.toThrow(InvalidUUIDError);
      expect(locationDAO.getAllLocations).not.toHaveBeenCalled();
    });
  });

  describe('getLocationByID', () => {
    it('returns the location when found', async () => {
      const result = await service().getLocationByID(validLocationId, viewerId);
      expect(result).toEqual(baseLocation);
      expect(locationDAO.getLocationByID).toHaveBeenCalledWith(validLocationId, viewerId, false);
    });

    it('throws InvalidUUIDError for an invalid UUID', async () => {
      await expect(service().getLocationByID('not-a-uuid', viewerId)).rejects.toThrow(
        InvalidUUIDError,
      );
      expect(locationDAO.getLocationByID).not.toHaveBeenCalled();
    });

    it('throws InvalidUUIDError for a malformed viewerId', async () => {
      await expect(service().getLocationByID(validLocationId, 'nope')).rejects.toThrow(
        InvalidUUIDError,
      );
      expect(locationDAO.getLocationByID).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the location doesn't exist or isn't visible", async () => {
      (locationDAO.getLocationByID as any).mockResolvedValue(null);
      await expect(service().getLocationByID(validLocationId, viewerId)).rejects.toThrow(
        NotFoundError,
      );
    });
  });

  describe('getLocationsByBusinessID', () => {
    it('returns locations for an existing business', async () => {
      const result = await service().getLocationsByBusinessID(validBusinessId, viewerId);
      expect(result).toEqual([baseLocation]);
      expect(businessDAO.getBusinessByID).toHaveBeenCalledWith(validBusinessId, viewerId);
    });

    it('throws InvalidUUIDError for an invalid UUID', async () => {
      await expect(service().getLocationsByBusinessID('not-a-uuid', viewerId)).rejects.toThrow(
        InvalidUUIDError,
      );
      expect(businessDAO.getBusinessByID).not.toHaveBeenCalled();
    });

    it('throws InvalidUUIDError for a malformed viewerId', async () => {
      await expect(service().getLocationsByBusinessID(validBusinessId, 'nope')).rejects.toThrow(
        InvalidUUIDError,
      );
      expect(businessDAO.getBusinessByID).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the business doesn't exist or isn't visible", async () => {
      (businessDAO.getBusinessByID as any).mockResolvedValue(null);
      await expect(service().getLocationsByBusinessID(validBusinessId, viewerId)).rejects.toThrow(
        NotFoundError,
      );
      expect(locationDAO.getLocationsByBusinessID).not.toHaveBeenCalled();
    });

    it('returns [] when the business has no locations', async () => {
      (locationDAO.getLocationsByBusinessID as any).mockResolvedValue([]);
      await expect(service().getLocationsByBusinessID(validBusinessId, viewerId)).resolves.toEqual(
        [],
      );
    });

    it('passes viewerId and includeDeleted through to the DAO', async () => {
      await service().getLocationsByBusinessID(validBusinessId, viewerId, true);
      expect(locationDAO.getLocationsByBusinessID).toHaveBeenCalledWith(
        validBusinessId,
        viewerId,
        true,
      );
    });
  });

  describe('updateLocationByID', () => {
    it('returns the updated location', async () => {
      const result = await service().updateLocationByID(validLocationId, {
        address: 'New Address',
      });
      expect(result).toEqual(baseLocation);
    });

    it('throws ValidationError when there are no fields to update', async () => {
      await expect(service().updateLocationByID(validLocationId, {})).rejects.toThrow(
        ValidationError,
      );
      expect(locationDAO.updateLocationByID).not.toHaveBeenCalled();
    });

    it('throws ValidationError when only lat is provided', async () => {
      await expect(service().updateLocationByID(validLocationId, { lat: 40.7128 })).rejects.toThrow(
        ValidationError,
      );
      expect(locationDAO.updateLocationByID).not.toHaveBeenCalled();
    });

    it('throws ValidationError when only lng is provided', async () => {
      await expect(service().updateLocationByID(validLocationId, { lng: -74.006 })).rejects.toThrow(
        ValidationError,
      );
      expect(locationDAO.updateLocationByID).not.toHaveBeenCalled();
    });

    it('accepts lat/lng of 0 provided together', async () => {
      await service().updateLocationByID(validLocationId, { lat: 0, lng: 0 });
      expect(locationDAO.updateLocationByID).toHaveBeenCalledWith(
        validLocationId,
        expect.objectContaining({ lat: 0, lng: 0 }),
      );
    });

    it('throws ValidationError for an out-of-range lat/lng pair', async () => {
      await expect(
        service().updateLocationByID(validLocationId, { lat: 999, lng: 0 }),
      ).rejects.toThrow(ValidationError);
      expect(locationDAO.updateLocationByID).not.toHaveBeenCalled();
    });

    it('throws ValidationError for a zero geofence_radius', async () => {
      await expect(
        service().updateLocationByID(validLocationId, { geofence_radius: 0 }),
      ).rejects.toThrow(ValidationError);
      expect(locationDAO.updateLocationByID).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the update target doesn't exist", async () => {
      (locationDAO.updateLocationByID as any).mockResolvedValue(null);
      await expect(
        service().updateLocationByID(validLocationId, { address: 'New Address' }),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe('deleteLocationByID', () => {
    it('deletes an active location', async () => {
      await service().deleteLocationByID(validLocationId, viewerId);
      expect(locationDAO.getLocationByID).toHaveBeenCalledWith(validLocationId, viewerId, true);
      expect(locationDAO.deleteLocationByID).toHaveBeenCalledWith(validLocationId);
    });

    it("throws NotFoundError when the location doesn't exist", async () => {
      (locationDAO.getLocationByID as any).mockResolvedValue(null);
      await expect(service().deleteLocationByID(validLocationId, viewerId)).rejects.toThrow(
        NotFoundError,
      );
    });

    it('throws ValidationError when already deleted', async () => {
      (locationDAO.getLocationByID as any).mockResolvedValue({ ...baseLocation, deleted: true });
      await expect(service().deleteLocationByID(validLocationId, viewerId)).rejects.toThrow(
        ValidationError,
      );
    });
  });

  describe('getNearbyLocations', () => {
    const validQuery = { lat: 49.2827, lng: -123.1207 };

    it('passes the viewer, box, default limit and usable statuses to the DAO', async () => {
      await service().getNearbyLocations(viewerId, validQuery);

      expect(locationDAO.getNearbyLocations).toHaveBeenCalledWith(
        viewerId,
        expect.objectContaining({ lat: 49.2827, lng: -123.1207 }),
        20,
        { stampStatuses: ['active', 'completed'], giftStatuses: ['active'] },
      );
    });

    it('derives the box from the radius and latitude', async () => {
      await service().getNearbyLocations(viewerId, { lat: 60, lng: 10 });

      const box = (locationDAO.getNearbyLocations as any).mock.calls[0][1];
      expect(box.latDelta).toBeCloseTo(5000 / 111320, 6);
      expect(box.lngDelta).toBeCloseTo(5000 / (111320 * 0.5), 4); // cos(60°) = 0.5
    });

    it('does not blow up the longitude delta at the poles', async () => {
      await service().getNearbyLocations(viewerId, { lat: 90, lng: 0 });

      const box = (locationDAO.getNearbyLocations as any).mock.calls[0][1];
      expect(Number.isFinite(box.lngDelta)).toBe(true);
    });

    it('clamps limit to 100', async () => {
      await service().getNearbyLocations(viewerId, { ...validQuery, limit: 500 });
      expect((locationDAO.getNearbyLocations as any).mock.calls[0][2]).toBe(100);
    });

    it('uses the limit when it is within range', async () => {
      await service().getNearbyLocations(viewerId, { ...validQuery, limit: 7 });
      expect((locationDAO.getNearbyLocations as any).mock.calls[0][2]).toBe(7);
    });

    it.each([0, -1, 1.5, NaN])('rejects limit %s', async (limit) => {
      await expect(
        service().getNearbyLocations(viewerId, { ...validQuery, limit }),
      ).rejects.toThrow(ValidationError);
      expect(locationDAO.getNearbyLocations).not.toHaveBeenCalled();
    });

    it.each([{ lng: 1 }, { lat: 1 }, {}])('rejects a missing coordinate: %j', async (query) => {
      await expect(service().getNearbyLocations(viewerId, query)).rejects.toThrow(ValidationError);
      expect(locationDAO.getNearbyLocations).not.toHaveBeenCalled();
    });

    it('rejects non-numeric coordinates', async () => {
      await expect(service().getNearbyLocations(viewerId, { lat: NaN, lng: 0 })).rejects.toThrow(
        'lat and lng must be numbers',
      );
    });

    it('rejects out-of-range coordinates', async () => {
      await expect(service().getNearbyLocations(viewerId, { lat: 91, lng: 0 })).rejects.toThrow(
        ValidationError,
      );
    });

    it('rejects a malformed viewerId', async () => {
      await expect(service().getNearbyLocations('nope', validQuery)).rejects.toThrow(
        InvalidUUIDError,
      );
      expect(locationDAO.getNearbyLocations).not.toHaveBeenCalled();
    });
  });
});

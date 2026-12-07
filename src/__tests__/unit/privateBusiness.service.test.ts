import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  createPrivateBusinessService,
  DEFAULT_GEOFENCE_RADIUS_METERS,
  DUPLICATE_RADIUS_METERS,
} from '../../services/privateBusiness.service';
import type { BusinessDAO, LocationDAO } from '../../dao';
import type { PoolClient } from 'pg';
import { ConflictError, ValidationError, InvalidBusinessType } from '../../utils/validators';

describe('privateBusinessService.createPrivateBusinessWithLocation', () => {
  let businessDAO: BusinessDAO;
  let locationDAO: LocationDAO;
  const executor = { query: vi.fn() } as unknown as PoolClient;

  const viewerId = 'a1b2c3d4-0000-0000-0000-000000000005';
  const valid = {
    name: "  Joe's   Cafe ",
    type: 'cafe' as const,
    address: ' 1 Main St ',
    lat: 49.28,
    lng: -123.12,
  };

  beforeEach(() => {
    businessDAO = {
      createBusiness: vi.fn().mockResolvedValue({ id: 'b1' }),
      findNearbyBusinessByName: vi.fn().mockResolvedValue(null),
    } as unknown as BusinessDAO;
    locationDAO = {
      createLocation: vi.fn().mockResolvedValue({ id: 'l1' }),
    } as unknown as LocationDAO;
  });

  function service() {
    return createPrivateBusinessService(businessDAO, locationDAO);
  }

  it('creates the business then the location, owned by the viewer, on the given executor', async () => {
    const result = await service().createPrivateBusinessWithLocation(viewerId, valid, executor);

    expect(result).toEqual({ business: { id: 'b1' }, location: { id: 'l1' } });
    expect(businessDAO.createBusiness).toHaveBeenCalledWith(
      {
        name: "Joe's Cafe",
        type: 'cafe',
        source: 'user',
        external_id: null,
        owner_user_id: viewerId,
        imported_at: null,
      },
      executor,
    );
    expect(locationDAO.createLocation).toHaveBeenCalledWith(
      {
        business_id: 'b1',
        address: '1 Main St',
        lat: 49.28,
        lng: -123.12,
        geofence_radius: DEFAULT_GEOFENCE_RADIUS_METERS,
        source: 'user',
        external_id: null,
        owner_user_id: viewerId,
        imported_at: null,
      },
      executor,
    );
  });

  it('uses a provided geofence_radius instead of the default', async () => {
    await service().createPrivateBusinessWithLocation(
      viewerId,
      { ...valid, geofence_radius: 40 },
      executor,
    );
    expect(locationDAO.createLocation).toHaveBeenCalledWith(
      expect.objectContaining({ geofence_radius: 40 }),
      executor,
    );
  });

  it('runs the duplicate guard with the normalized name, a 100 m box and the executor', async () => {
    await service().createPrivateBusinessWithLocation(viewerId, valid, executor);

    expect(businessDAO.findNearbyBusinessByName).toHaveBeenCalledWith(
      viewerId,
      "joe's cafe",
      expect.objectContaining({ lat: 49.28, lng: -123.12 }),
      DUPLICATE_RADIUS_METERS,
      executor,
    );
  });

  it('throws ConflictError with the existing business and creates nothing on a duplicate', async () => {
    const existing = { id: 'existing-b' };
    (businessDAO.findNearbyBusinessByName as any).mockResolvedValue({
      business: existing,
      location_id: 'existing-l',
    });

    const err = await service()
      .createPrivateBusinessWithLocation(viewerId, valid, executor)
      .catch((e) => e);

    expect(err).toBeInstanceOf(ConflictError);
    expect(err.details).toEqual({
      existing_business: existing,
      existing_location_id: 'existing-l',
    });
    expect(businessDAO.createBusiness).not.toHaveBeenCalled();
    expect(locationDAO.createLocation).not.toHaveBeenCalled();
  });

  describe('validation (nothing touches the DAOs)', () => {
    const cases: Array<[string, object, new (...a: any[]) => Error]> = [
      ['missing name', { name: undefined }, ValidationError],
      ['missing address', { address: undefined }, ValidationError],
      ['missing lat', { lat: undefined }, ValidationError],
      ['blank name', { name: '   ' }, ValidationError],
      ['blank address', { address: '' }, ValidationError],
      ['non-string name', { name: 42 }, ValidationError],
      ['invalid type', { type: 'not-a-type' }, InvalidBusinessType],
      ['string lat', { lat: '49.28' }, ValidationError],
      ['NaN lng', { lng: NaN }, ValidationError],
      ['out-of-range lat', { lat: 200 }, ValidationError],
      ['out-of-range lng', { lng: -200 }, ValidationError],
      ['zero radius', { geofence_radius: 0 }, ValidationError],
      ['negative radius', { geofence_radius: -5 }, ValidationError],
    ];

    it.each(cases)('rejects %s', async (_label, patch, errorClass) => {
      await expect(
        service().createPrivateBusinessWithLocation(
          viewerId,
          { ...valid, ...patch } as any,
          executor,
        ),
      ).rejects.toThrow(errorClass);

      expect(businessDAO.findNearbyBusinessByName).not.toHaveBeenCalled();
      expect(businessDAO.createBusiness).not.toHaveBeenCalled();
    });

    it('rejects a malformed viewerId', async () => {
      await expect(
        service().createPrivateBusinessWithLocation('not-a-uuid', valid, executor),
      ).rejects.toThrow();
      expect(businessDAO.createBusiness).not.toHaveBeenCalled();
    });

    it('accepts lat/lng of 0', async () => {
      await service().createPrivateBusinessWithLocation(
        viewerId,
        { ...valid, lat: 0, lng: 0 },
        executor,
      );
      expect(businessDAO.createBusiness).toHaveBeenCalled();
    });
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createBusinessService } from '../../services/business.service';
import type { BusinessDAO } from '../../dao';
import {
  NotFoundError,
  ValidationError,
  InvalidBusinessType,
  InvalidUUIDError,
} from '../../utils/validators';

describe('businessService', () => {
  let businessDAO: BusinessDAO;

  const validBusinessId = 'a1b2c3d4-0000-0000-0000-000000000001';
  const viewerId = 'a1b2c3d4-0000-0000-0000-000000000005';

  const baseBusiness = {
    id: validBusinessId,
    name: 'Test Business 1',
    type: 'cafe' as const,
    deleted: false,
  };

  beforeEach(() => {
    businessDAO = {
      createBusiness: vi.fn().mockResolvedValue(baseBusiness),
      getAllBusinesses: vi.fn().mockResolvedValue([baseBusiness]),
      getBusinessByID: vi.fn().mockResolvedValue(baseBusiness),
      updateBusinessByID: vi.fn().mockResolvedValue(baseBusiness),
      deleteBusinessByID: vi.fn().mockResolvedValue(undefined),
    } as unknown as BusinessDAO;
  });

  function service() {
    return createBusinessService(businessDAO);
  }

  const validCreate = {
    name: 'Test Business 1',
    type: 'cafe' as const,
    source: 'osm' as const,
    external_id: null,
    owner_user_id: null,
    imported_at: null,
  };

  describe('createBusiness', () => {
    it('creates a business with valid fields', async () => {
      const result = await service().createBusiness(validCreate);
      expect(result).toEqual(baseBusiness);
      expect(businessDAO.createBusiness).toHaveBeenCalled();
    });

    it('throws ValidationError when name is missing', async () => {
      await expect(service().createBusiness({ type: 'cafe' } as any)).rejects.toThrow(
        ValidationError,
      );
      expect(businessDAO.createBusiness).not.toHaveBeenCalled();
    });

    it('throws ValidationError when type is missing', async () => {
      await expect(service().createBusiness({ name: 'Test' } as any)).rejects.toThrow(
        ValidationError,
      );
      expect(businessDAO.createBusiness).not.toHaveBeenCalled();
    });

    it('throws InvalidBusinessType for an invalid type', async () => {
      await expect(
        service().createBusiness({ ...validCreate, type: 'not-a-type' } as any),
      ).rejects.toThrow(InvalidBusinessType);
      expect(businessDAO.createBusiness).not.toHaveBeenCalled();
    });

    it('throws ValidationError when a user business has no owner', async () => {
      await expect(
        service().createBusiness({ ...validCreate, source: 'user' } as any),
      ).rejects.toThrow('user rows require owner_user_id');
      expect(businessDAO.createBusiness).not.toHaveBeenCalled();
    });

    it('throws ValidationError when an osm business has an owner', async () => {
      await expect(
        service().createBusiness({ ...validCreate, owner_user_id: viewerId } as any),
      ).rejects.toThrow('osm rows cannot have an owner');
      expect(businessDAO.createBusiness).not.toHaveBeenCalled();
    });

    it('throws ValidationError for an unknown source', async () => {
      await expect(
        service().createBusiness({ ...validCreate, source: 'banana' } as any),
      ).rejects.toThrow('Invalid source');
      expect(businessDAO.createBusiness).not.toHaveBeenCalled();
    });
  });

  describe('getAllBusinesses', () => {
    it('returns all businesses visible to the viewer', async () => {
      const result = await service().getAllBusinesses(viewerId);
      expect(result).toEqual([baseBusiness]);
      expect(businessDAO.getAllBusinesses).toHaveBeenCalledWith(viewerId, false);
    });

    it('throws InvalidUUIDError for a malformed viewerId', async () => {
      await expect(service().getAllBusinesses('nope')).rejects.toThrow(InvalidUUIDError);
      expect(businessDAO.getAllBusinesses).not.toHaveBeenCalled();
    });
  });

  describe('getBusinessByID', () => {
    it('returns the business when found', async () => {
      const result = await service().getBusinessByID(validBusinessId, viewerId);
      expect(result).toEqual(baseBusiness);
      expect(businessDAO.getBusinessByID).toHaveBeenCalledWith(validBusinessId, viewerId, false);
    });

    it("throws NotFoundError when the business doesn't exist or isn't visible", async () => {
      (businessDAO.getBusinessByID as any).mockResolvedValue(null);
      await expect(service().getBusinessByID(validBusinessId, viewerId)).rejects.toThrow(
        NotFoundError,
      );
    });

    it('throws InvalidUUIDError for a malformed viewerId', async () => {
      await expect(service().getBusinessByID(validBusinessId, 'nope')).rejects.toThrow(
        InvalidUUIDError,
      );
      expect(businessDAO.getBusinessByID).not.toHaveBeenCalled();
    });
  });

  describe('updateBusinessByID', () => {
    it('returns the updated business', async () => {
      const result = await service().updateBusinessByID(validBusinessId, { name: 'New name' });
      expect(result).toEqual(baseBusiness);
    });

    it('validates type when included in the update', async () => {
      await expect(
        service().updateBusinessByID(validBusinessId, { type: 'invalid' } as any),
      ).rejects.toThrow(InvalidBusinessType);
      expect(businessDAO.updateBusinessByID).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the update target doesn't exist", async () => {
      (businessDAO.updateBusinessByID as any).mockResolvedValue(null);
      await expect(
        service().updateBusinessByID(validBusinessId, { name: 'New name' }),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe('deleteBusinessByID', () => {
    it('deletes an active business', async () => {
      await service().deleteBusinessByID(validBusinessId, viewerId);
      expect(businessDAO.getBusinessByID).toHaveBeenCalledWith(validBusinessId, viewerId, true);
      expect(businessDAO.deleteBusinessByID).toHaveBeenCalledWith(validBusinessId);
    });

    it("throws NotFoundError when the business doesn't exist", async () => {
      (businessDAO.getBusinessByID as any).mockResolvedValue(null);
      await expect(service().deleteBusinessByID(validBusinessId, viewerId)).rejects.toThrow(
        NotFoundError,
      );
    });

    it('throws ValidationError when already deleted', async () => {
      (businessDAO.getBusinessByID as any).mockResolvedValue({ ...baseBusiness, deleted: true });
      await expect(service().deleteBusinessByID(validBusinessId, viewerId)).rejects.toThrow(
        ValidationError,
      );
    });
  });
});

import { BusinessDAO } from '../dao';
import { Business, CreateBusinessInput, UpdateBusinessInput } from '../models/business.model';
import {
  NotFoundError,
  validateBusinessType,
  validateUUID,
  ValidationError,
} from '../utils/validators';
import { requireFields, validateProvenance } from './helpers.service';

export type BusinessService = {
  createBusiness(fields: CreateBusinessInput): Promise<Business>;
  getAllBusinesses(viewerId: string, includeDeleted?: boolean): Promise<Business[]>;
  getBusinessByID(id: string, viewerId: string, includeDeleted?: boolean): Promise<Business>;
  updateBusinessByID(id: string, updates: UpdateBusinessInput): Promise<Business>;
  deleteBusinessByID(id: string, viewerId: string): Promise<void>;
};

export function createBusinessService(businessDAO: BusinessDAO): BusinessService {
  return {
    async createBusiness(fields: CreateBusinessInput): Promise<Business> {
      // check required fields
      requireFields(fields, ['name', 'type', 'source']);
      validateBusinessType(fields.type);
      validateProvenance(fields);

      return await businessDAO.createBusiness(fields);
    },

    async getBusinessByID(
      id: string,
      viewerId: string,
      includeDeleted: boolean = false,
    ): Promise<Business> {
      validateUUID(id);
      validateUUID(viewerId);

      const fetchedBusiness = await businessDAO.getBusinessByID(id, viewerId, includeDeleted);

      if (!fetchedBusiness) {
        throw new NotFoundError('Could not find business');
      }

      return fetchedBusiness;
    },

    async getAllBusinesses(viewerId: string, includeDeleted: boolean = false): Promise<Business[]> {
      validateUUID(viewerId);

      return businessDAO.getAllBusinesses(viewerId, includeDeleted);
    },

    async updateBusinessByID(id: string, updates: UpdateBusinessInput): Promise<Business> {
      validateUUID(id);

      if (updates.type !== undefined) {
        validateBusinessType(updates.type);
      }

      const updatedBusiness = await businessDAO.updateBusinessByID(id, updates);

      if (!updatedBusiness) {
        throw new NotFoundError('Could not update business');
      }

      return updatedBusiness;
    },

    async deleteBusinessByID(id: string, viewerId: string): Promise<void> {
      validateUUID(id);
      validateUUID(viewerId);

      const fetchedBusiness = await businessDAO.getBusinessByID(id, viewerId, true);
      if (!fetchedBusiness) {
        throw new NotFoundError('Could not find business to delete');
      }

      if (fetchedBusiness.deleted) {
        throw new ValidationError('Business already deleted');
      }

      await businessDAO.deleteBusinessByID(id);
    },
  };
}

import { BusinessDAO, StampCardDAO, UserDAO } from '../dao';
import {
  StampCard,
  CreateStampCardRequestBody,
  UpdateStampCardInput,
  StampCardListItem,
} from '../models/stamp-card.model';
import { NotFoundError, validateUUID, ValidationError } from '../utils/validators';
import { Pool } from 'pg';
import { assertExists, requireFields, validatePositiveInteger } from './helpers.service';
import { withTransaction } from '../lib/db';
import { PrivateBusinessService } from './privateBusiness.service';

export type StampCardService = {
  createStampCard(fields: CreateStampCardRequestBody): Promise<StampCard>;
  getAllStampCardsByUserId(user_id: string, includeDeleted?: boolean): Promise<StampCardListItem[]>;
  getStampCardByID(id: string, user_id: string): Promise<StampCard>;
  updateStampCardByID(
    id: string,
    user_id: string,
    updates: UpdateStampCardInput,
  ): Promise<StampCard>;
  deleteStampCardByID(id: string, user_id: string): Promise<void>;
};

export function createStampCardService(
  stampCardDAO: StampCardDAO,
  userDAO: UserDAO,
  businessDAO: BusinessDAO,
  privateBusinessService: PrivateBusinessService,
  pool: Pool,
): StampCardService {
  async function loadOwnedCard(id: string, user_id: string, includeDeleted = false) {
    validateUUID(id);
    validateUUID(user_id);

    const card = await stampCardDAO.getStampCardByID(id, includeDeleted);

    // Same error for "missing" and "not yours", so IDs can't be probed for existence
    if (!card || card.user_id !== user_id) {
      throw new NotFoundError('Could not find stamp card');
    }
    return card;
  }

  return {
    async createStampCard(fields: CreateStampCardRequestBody): Promise<StampCard> {
      requireFields(fields, ['user_id', 'stamps_needed']);
      validatePositiveInteger(fields.stamps_needed, 'stamps_needed');
      validateUUID(fields.user_id);

      const { new_business, business_id, ...cardFields } = fields;

      const hasBusinessId = business_id !== undefined && business_id !== null;
      const hasNewBusiness = new_business !== undefined && new_business !== null;
      if (hasBusinessId === hasNewBusiness) {
        throw new ValidationError('Provide exactly one of business_id or new_business');
      }

      await assertExists(() => userDAO.getUserByID(fields.user_id), 'User not found');

      if (hasNewBusiness) {
        if (typeof new_business !== 'object' || Array.isArray(new_business)) {
          throw new ValidationError('new_business must be an object');
        }

        // business, location and card commit together or not at all
        return withTransaction(pool, async (client) => {
          const { business } = await privateBusinessService.createPrivateBusinessWithLocation(
            fields.user_id,
            new_business,
            client,
          );
          return stampCardDAO.createStampCard({ ...cardFields, business_id: business.id }, client);
        });
      }

      const existingBusinessId = business_id as string;
      validateUUID(existingBusinessId);
      await assertExists(
        () => businessDAO.getBusinessByID(existingBusinessId, fields.user_id),
        'Business not found',
      );

      return await stampCardDAO.createStampCard(
        { ...cardFields, business_id: existingBusinessId },
        pool,
      );
    },

    async getAllStampCardsByUserId(
      user_id: string,
      includeDeleted = false,
    ): Promise<StampCardListItem[]> {
      validateUUID(user_id);
      await assertExists(() => userDAO.getUserByID(user_id), 'User not found');

      return stampCardDAO.getAllStampCardsByUserID(user_id, includeDeleted);
    },

    async getStampCardByID(id: string, user_id: string): Promise<StampCard> {
      return loadOwnedCard(id, user_id);
    },

    async updateStampCardByID(
      id: string,
      user_id: string,
      updates: UpdateStampCardInput,
    ): Promise<StampCard> {
      await loadOwnedCard(id, user_id);

      const safeUpdates: UpdateStampCardInput = {
        nickname: updates.nickname,
        notes: updates.notes,
        notify_window_days: updates.notify_window_days,
        notify_window_start_time: updates.notify_window_start_time,
        notify_window_end_time: updates.notify_window_end_time,
        notification_cooldown_seconds: updates.notification_cooldown_seconds,
        expiration_date: updates.expiration_date,
      };

      const updatedStampCard = await stampCardDAO.updateStampCardByID(id, safeUpdates);
      if (!updatedStampCard) {
        throw new NotFoundError('Could not find stamp card');
      }
      return updatedStampCard;
    },

    async deleteStampCardByID(id: string, user_id: string): Promise<void> {
      // includeDeleted = true so an already-deleted card is a 400, not a 404
      const card = await loadOwnedCard(id, user_id, true);

      if (card.deleted) {
        throw new ValidationError('StampCard already deleted');
      }

      await stampCardDAO.deleteStampCardByID(id);
    },
  };
}

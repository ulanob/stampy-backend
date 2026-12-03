import { BusinessDAO, GiftCardDAO, UserDAO } from '../dao';
import {
  GiftCard,
  UpdateGiftCardInput,
  CreateGiftCardRequestBody,
} from '../models/gift-card.model';
import { ConflictError, NotFoundError, validateUUID, ValidationError } from '../utils/validators';
import { Pool } from 'pg';
import {
  assertExists,
  isUniqueViolation,
  requireFields,
  toCents,
  validatePositiveNumber,
} from './helpers.service';
import { withTransaction } from '../lib/db';
import { GiftCardEventService } from './giftCardEvent.service';

export type GiftCardService = {
  createGiftCard(fields: CreateGiftCardRequestBody): Promise<GiftCard>;
  getAllGiftCardsByUserId(user_id: string, includeDeleted?: boolean): Promise<GiftCard[]>;
  getGiftCardByID(id: string, user_id: string): Promise<GiftCard>;
  updateGiftCardByID(id: string, user_id: string, updates: UpdateGiftCardInput): Promise<GiftCard>;
  deleteGiftCardByID(id: string, user_id: string): Promise<void>;
};

export function createGiftCardService(
  giftCardDAO: GiftCardDAO,
  userDAO: UserDAO,
  businessDAO: BusinessDAO,
  giftCardEventService: GiftCardEventService,
  pool: Pool,
): GiftCardService {
  async function loadOwnedCard(id: string, user_id: string, includeDeleted = false) {
    validateUUID(id);
    validateUUID(user_id);

    const card = await giftCardDAO.getGiftCardByID(id, includeDeleted);

    // Same error for "missing" and "not yours", so IDs can't be probed for existence
    if (!card || card.user_id !== user_id) {
      throw new NotFoundError('Could not find gift card');
    }
    return card;
  }
  return {
    async createGiftCard(fields: CreateGiftCardRequestBody): Promise<GiftCard> {
      requireFields(fields, ['user_id', 'business_id', 'currency', 'amount', 'request_id']);

      validateUUID(fields.user_id);
      validateUUID(fields.business_id);
      // validated up front because the replay comparison below needs a real number
      validatePositiveNumber(fields.amount, 'amount');

      const { amount, location_id, request_id, ...cardFields } = fields;

      await assertExists(() => userDAO.getUserByID(fields.user_id), 'User not found');
      await assertExists(
        () => businessDAO.getBusinessByID(fields.business_id, fields.user_id),
        'Business not found',
      );

      // a retried request_id returns the original card instead of creating a second one
      const replayExisting = async (): Promise<GiftCard | null> => {
        const existing = await giftCardEventService.getOwnedGiftCardEventByRequestID(
          request_id,
          fields.user_id,
        );
        if (!existing) return null;

        const card = await giftCardDAO.getGiftCardByID(existing.gift_card_id, true);
        if (!card) throw new NotFoundError('Could not find gift card');

        if (
          existing.type !== 'balance_added' ||
          toCents(existing.amount) !== toCents(amount) ||
          existing.location_id !== (location_id ?? null) ||
          card.business_id !== fields.business_id
        ) {
          throw new ConflictError('request_id has already been used with a different request');
        }
        return card;
      };

      const replayed = await replayExisting();
      if (replayed) return replayed;

      try {
        return await withTransaction(pool, async (client) => {
          const newCard = await giftCardDAO.createGiftCard(
            { ...cardFields, status: 'active' },
            client,
          );

          await giftCardEventService.createGiftCardEvent(
            {
              gift_card_id: newCard.id,
              user_id: fields.user_id,
              location_id: location_id ?? null,
              request_id,
              type: 'balance_added',
              amount,
            },
            client,
          );

          // current_balance set to amount as card creation only has one event: balance_added.
          return { ...newCard, current_balance: amount };
        });
      } catch (err) {
        // two simultaneous creates with one request_id both pass the check above; the unique
        // index rejects the loser, and its transaction (including its new card) is rolled back
        if (isUniqueViolation(err, 'gift_card_events_request_id_idx')) {
          const replayed = await replayExisting();
          if (replayed) return replayed;
        }
        throw err;
      }
    },

    async getAllGiftCardsByUserId(user_id: string, includeDeleted = false): Promise<GiftCard[]> {
      validateUUID(user_id);
      await assertExists(() => userDAO.getUserByID(user_id), 'User not found');

      return giftCardDAO.getAllGiftCardsByUserID(user_id, includeDeleted);
    },

    async getGiftCardByID(id: string, user_id: string): Promise<GiftCard> {
      return loadOwnedCard(id, user_id);
    },

    async updateGiftCardByID(
      id: string,
      user_id: string,
      updates: UpdateGiftCardInput,
    ): Promise<GiftCard> {
      await loadOwnedCard(id, user_id);

      const safeUpdates: UpdateGiftCardInput = {
        nickname: updates.nickname,
        notes: updates.notes,
        notify_window_days: updates.notify_window_days,
        notify_window_start_time: updates.notify_window_start_time,
        notify_window_end_time: updates.notify_window_end_time,
        notification_cooldown_seconds: updates.notification_cooldown_seconds,
        expiration_date: updates.expiration_date,
      };

      const updatedGiftCard = await giftCardDAO.updateGiftCardByID(id, safeUpdates);
      if (!updatedGiftCard) {
        throw new NotFoundError('Could not find gift card');
      }
      return updatedGiftCard;
    },

    async deleteGiftCardByID(id: string, user_id: string): Promise<void> {
      // includeDeleted = true so an already-deleted card is a 400, not a 404
      const card = await loadOwnedCard(id, user_id, true);

      if (card.deleted) {
        throw new ValidationError('Gift card already deleted');
      }

      await giftCardDAO.deleteGiftCardByID(id);
    },
  };
}

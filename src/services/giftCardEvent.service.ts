import { GiftCardDAO, GiftCardEventDAO } from '../dao';
import { Pool } from 'pg';
import { withTransaction } from '../lib/db';
import { GiftCardStatus } from '../models/gift-card.model';
import {
  CreateGiftCardEventInput,
  GiftCardEvent,
  GiftCardEventType,
} from '../models/gift-card-event.model';
import { ConflictError, NotFoundError, validateUUID, ValidationError } from '../utils/validators';
import {
  isUniqueViolation,
  requireFields,
  toCents,
  validatePositiveNumber,
} from './helpers.service';
import { Executor } from '../dao/types';

export type GiftCardEventService = {
  createGiftCardEvent(
    fields: CreateGiftCardEventInput,
    executor?: Executor,
  ): Promise<GiftCardEvent>;
  getGiftCardEventsByGiftCardID(gift_card_id: string, user_id: string): Promise<GiftCardEvent[]>;
  getGiftCardEventByRequestID(
    request_id: string,
    gift_card_id: string,
    user_id: string,
  ): Promise<GiftCardEvent | null>;
  getAllGiftCardEventsByUserID(user_id: string): Promise<GiftCardEvent[]>;
  getOwnedGiftCardEventByRequestID(
    request_id: string,
    user_id: string,
  ): Promise<GiftCardEvent | null>;
};

export function createGiftCardEventService(
  giftCardEventDAO: GiftCardEventDAO,
  giftCardDAO: GiftCardDAO,
  pool: Pool,
): GiftCardEventService {
  return {
    async createGiftCardEvent(fields, executor?: Executor): Promise<GiftCardEvent> {
      requireFields(fields, ['user_id', 'gift_card_id', 'request_id', 'type', 'amount']);
      validateUUID(fields.gift_card_id);
      validateUUID(fields.user_id);

      const AMOUNT_EVENT_TYPES: GiftCardEventType[] = ['balance_added', 'balance_redeemed'];

      if (AMOUNT_EVENT_TYPES.includes(fields.type)) {
        validatePositiveNumber(fields.amount, 'amount');
      } else if (fields.amount !== 0) {
        throw new ValidationError(`amount must be 0 for ${fields.type} events`);
      }

      const resolveReplay = (existing: GiftCardEvent): GiftCardEvent => {
        if (existing.user_id !== fields.user_id || existing.gift_card_id !== fields.gift_card_id) {
          throw new ValidationError('request_id has already been used');
        }

        if (
          existing.type !== fields.type ||
          toCents(existing.amount) !== toCents(fields.amount) ||
          existing.location_id !== (fields.location_id ?? null)
        ) {
          throw new ConflictError('request_id has already been used with a different request');
        }
        return existing;
      };

      const run = async (client: Executor): Promise<GiftCardEvent> => {
        await giftCardDAO.lockGiftCardByID(fields.gift_card_id, fields.user_id, client);

        const existing = await giftCardEventDAO.getGiftCardEventByRequestID(
          fields.request_id,
          client,
        );
        if (existing) return resolveReplay(existing);

        const card = await giftCardDAO.getGiftCardByID(fields.gift_card_id, false, client);
        if (!card || card.user_id !== fields.user_id) {
          throw new NotFoundError('Could not find gift card');
        }

        // handle gift card event types
        const NO_ADD_STATUSES: GiftCardStatus[] = ['expired', 'cancelled'];
        const NO_REDEEM_STATUSES: GiftCardStatus[] = ['expired', 'cancelled'];

        let newStatus = card.status;

        switch (fields.type) {
          case 'balance_added': {
            if (NO_ADD_STATUSES.includes(card.status)) {
              throw new ValidationError(`Cannot add balance to a ${card.status} card`);
            }
            break;
          }

          case 'balance_redeemed': {
            if (NO_REDEEM_STATUSES.includes(card.status)) {
              throw new ValidationError(`Cannot redeem from a ${card.status} card`);
            }
            if (Math.round(card.current_balance * 100) - Math.round(fields.amount * 100) < 0) {
              throw new ValidationError('Cannot redeem more than the card balance');
            }
            break;
          }

          case 'card_expired': {
            newStatus = 'expired';
            break;
          }

          case 'card_deleted': {
            newStatus = 'cancelled';
            break;
          }
        }

        const event = await giftCardEventDAO.createGiftCardEvent(fields, client);
        await giftCardDAO.updateGiftCardByID(card.id, { status: newStatus }, client);

        return event;
      };

      if (executor) return run(executor);

      try {
        return await withTransaction(pool, run);
      } catch (err) {
        if (isUniqueViolation(err, 'gift_card_events_request_id_idx')) {
          const existing = await giftCardEventDAO.getGiftCardEventByRequestID(fields.request_id);
          if (existing) return resolveReplay(existing);
        }
        throw err;
      }
    },

    async getGiftCardEventByRequestID(
      request_id: string,
      gift_card_id: string,
      user_id: string,
    ): Promise<GiftCardEvent | null> {
      validateUUID(request_id);
      validateUUID(gift_card_id);
      validateUUID(user_id);

      const event = await giftCardEventDAO.getGiftCardEventByRequestID(request_id);
      if (!event || event.user_id !== user_id || event.gift_card_id !== gift_card_id) return null;

      return event;
    },

    async getGiftCardEventsByGiftCardID(
      gift_card_id: string,
      user_id: string,
    ): Promise<GiftCardEvent[]> {
      validateUUID(gift_card_id);
      validateUUID(user_id);

      const card = await giftCardDAO.getGiftCardByID(gift_card_id);
      if (!card || card.user_id !== user_id) throw new NotFoundError('Could not find gift card');

      return giftCardEventDAO.getGiftCardEventsByGiftCardID(gift_card_id);
    },

    async getAllGiftCardEventsByUserID(user_id: string): Promise<GiftCardEvent[]> {
      validateUUID(user_id);

      return giftCardEventDAO.getAllGiftCardEventsByUserID(user_id);
    },

    async getOwnedGiftCardEventByRequestID(
      request_id: string,
      user_id: string,
    ): Promise<GiftCardEvent | null> {
      validateUUID(request_id);
      validateUUID(user_id);

      const event = await giftCardEventDAO.getGiftCardEventByRequestID(request_id);
      return event && event.user_id === user_id ? event : null;
    },
  };
}

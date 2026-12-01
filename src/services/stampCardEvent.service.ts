import { StampCardDAO, StampCardEventDAO } from '../dao';
import { Pool } from 'pg';
import { withTransaction } from '../lib/db';
import { StampCardStatus } from '../models/stamp-card.model';
import {
  CreateStampCardEventInput,
  STAMP_QUANTITY_EVENT_TYPES,
  StampCardEvent,
} from '../models/stamp-card-event.model';
import { ConflictError, NotFoundError, validateUUID, ValidationError } from '../utils/validators';
import { requireFields, validatePositiveInteger, isUniqueViolation } from './helpers.service';
import { Executor } from '../dao/types';

export type StampCardEventService = {
  createStampCardEvent(
    fields: CreateStampCardEventInput,
    executor?: Executor,
  ): Promise<StampCardEvent>;
  getStampCardEventsByStampCardID(
    stamp_card_id: string,
    user_id: string,
  ): Promise<StampCardEvent[]>;
  getStampCardEventByRequestID(
    request_id: string,
    stamp_card_id: string,
    user_id: string,
  ): Promise<StampCardEvent | null>;
  getAllStampCardEventsByUserID(user_id: string): Promise<StampCardEvent[]>;
};

export function createStampCardEventService(
  stampCardEventDAO: StampCardEventDAO,
  stampCardDAO: StampCardDAO,
  pool: Pool,
): StampCardEventService {
  return {
    async createStampCardEvent(fields, executor?: Executor): Promise<StampCardEvent> {
      validateUUID(fields.stamp_card_id);
      requireFields(fields, ['user_id', 'stamp_card_id', 'request_id', 'type', 'quantity']);
      validateUUID(fields.user_id);

      if (STAMP_QUANTITY_EVENT_TYPES.includes(fields.type)) {
        validatePositiveInteger(fields.quantity, 'quantity');
      } else if (fields.quantity !== 0) {
        throw new ValidationError(`quantity must be 0 for ${fields.type} events`);
      }

      // a replay is only honoured for the same user and card, with the same payload
      const resolveReplay = (existing: StampCardEvent): StampCardEvent => {
        if (
          existing.user_id !== fields.user_id ||
          existing.stamp_card_id !== fields.stamp_card_id
        ) {
          throw new ValidationError('request_id has already been used');
        }

        // a stamp_added event stores only the quantity that fit on the card (the rest
        // overflows to a new card), so the stored quantity can be below the requested one
        const quantityMatches =
          fields.type === 'stamp_added'
            ? existing.quantity <= fields.quantity
            : existing.quantity === fields.quantity;

        if (
          existing.type !== fields.type ||
          !quantityMatches ||
          existing.location_id !== (fields.location_id ?? null)
        ) {
          throw new ConflictError('request_id has already been used with a different request');
        }
        return existing;
      };
      const run = async (client: Executor): Promise<StampCardEvent> => {
        // lock first, so every event on this card is serialized from here and the
        // idempotency lookup and card read below see committed state
        await stampCardDAO.lockStampCardByID(fields.stamp_card_id, fields.user_id, client);

        const existing = await stampCardEventDAO.getStampCardEventByRequestID(
          fields.request_id,
          client,
        );
        if (existing) return resolveReplay(existing);

        const card = await stampCardDAO.getStampCardByID(fields.stamp_card_id, false, client);
        if (!card || card.user_id !== fields.user_id)
          throw new NotFoundError('Could not find stamp card');

        // handle stamp card event types
        const NO_ADD_STATUSES: StampCardStatus[] = [
          'completed',
          'redeemed',
          'expired',
          'cancelled',
        ];
        const NO_REMOVE_STATUSES: StampCardStatus[] = ['redeemed', 'expired', 'cancelled'];

        let newStatus = card.status;

        let eventQuantity = fields.quantity;

        switch (fields.type) {
          case 'stamp_added': {
            if (NO_ADD_STATUSES.includes(card.status)) {
              throw new ValidationError(`Cannot add stamps to a ${card.status} card`);
            }

            // fill, check for overflow. automatically create new card if overflow
            const fillAmount = Math.min(fields.quantity, card.stamps_needed - card.stamps_acquired);
            const overflowAmount = fields.quantity - fillAmount;

            const newAcquired = card.stamps_acquired + fillAmount;
            if (newAcquired >= card.stamps_needed) newStatus = 'completed';
            eventQuantity = fillAmount;

            if (overflowAmount > 0) {
              const newCard = await stampCardDAO.createStampCard(
                {
                  user_id: card.user_id,
                  business_id: card.business_id,
                  nickname: card.nickname,
                  notes: null,
                  stamps_needed: card.stamps_needed,
                  status: 'active',
                  notify_window_days: null,
                  notify_window_start_time: null,
                  notify_window_end_time: null,
                  notification_time_sent: null,
                  notification_cooldown_seconds: null,
                  expiration_date: null,
                },
                client,
              );
              await stampCardEventDAO.createStampCardEvent(
                {
                  user_id: card.user_id,
                  stamp_card_id: newCard.id,
                  location_id: fields.location_id,
                  request_id: crypto.randomUUID(),
                  type: 'stamp_added',
                  quantity: overflowAmount,
                },
                client,
              );
            }
            break;
          }

          case 'stamp_removed': {
            if (NO_REMOVE_STATUSES.includes(card.status)) {
              throw new ValidationError(`Cannot remove stamps from a ${card.status} card`);
            }
            if (card.stamps_acquired - fields.quantity < 0) {
              throw new ValidationError('Cannot remove more stamps than the card has');
            }
            const newAcquired = card.stamps_acquired - fields.quantity;
            if (card.status === 'completed' && newAcquired < card.stamps_needed) {
              newStatus = 'active';
            }
            break;
          }

          case 'reward_redeemed': {
            if (card.status !== 'completed') {
              throw new ValidationError(`Cannot redeem reward on a ${card.status} card`);
            }
            newStatus = 'redeemed';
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

        const event = await stampCardEventDAO.createStampCardEvent(
          { ...fields, quantity: eventQuantity },
          client,
        );

        await stampCardDAO.updateStampCardByID(card.id, { status: newStatus }, client);

        return event;
      };

      // a caller-supplied executor is someone else's transaction: errors propagate as before
      if (executor) return run(executor);

      try {
        return await withTransaction(pool, run);
      } catch (err) {
        // two requests sharing a request_id on different cards don't share a lock, so the
        // unique index rejects the loser. The transaction is already rolled back here.
        if (isUniqueViolation(err, 'stamp_card_events_request_id_idx')) {
          const existing = await stampCardEventDAO.getStampCardEventByRequestID(fields.request_id);
          if (existing) return resolveReplay(existing);
        }
        throw err;
      }
    },

    async getStampCardEventByRequestID(request_id, stamp_card_id, user_id) {
      validateUUID(request_id);
      validateUUID(stamp_card_id);
      validateUUID(user_id);

      const event = await stampCardEventDAO.getStampCardEventByRequestID(request_id);
      if (!event || event.user_id !== user_id || event.stamp_card_id !== stamp_card_id) return null;
      return event;
    },

    async getStampCardEventsByStampCardID(stamp_card_id, user_id) {
      validateUUID(stamp_card_id);
      validateUUID(user_id);

      const card = await stampCardDAO.getStampCardByID(stamp_card_id);
      if (!card || card.user_id !== user_id) throw new NotFoundError('Could not find stamp card');

      return stampCardEventDAO.getStampCardEventsByStampCardID(stamp_card_id);
    },

    async getAllStampCardEventsByUserID(user_id: string): Promise<StampCardEvent[]> {
      validateUUID(user_id);
      const fetchedEvents = await stampCardEventDAO.getAllStampCardEventsByUserID(user_id);
      return fetchedEvents;
    },
  };
}

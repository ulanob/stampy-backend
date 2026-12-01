import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createStampCardEventService } from '../../services/stampCardEvent.service';
import type { StampCardDAO, StampCardEventDAO } from '../../dao';
import type { Pool, PoolClient } from 'pg';
import { ValidationError, NotFoundError, ConflictError } from '../../utils/validators';

describe('stampCardEventService.createStampCardEvent', () => {
  let mockClient: Partial<PoolClient>;
  let mockPool: Partial<Pool>;
  let stampCardDAO: StampCardDAO;
  let stampCardEventDAO: StampCardEventDAO;

  const baseCard = {
    id: 'a1b2c3d4-0000-0000-0000-000000000006',
    user_id: 'a1b2c3d4-0000-0000-0000-000000000005',
    business_id: 'a1b2c3d4-0000-0000-0000-000000000001',
    nickname: null,
    stamps_needed: 10,
    stamps_acquired: 5,
    status: 'active' as const,
  };

  const baseFields = {
    user_id: baseCard.user_id,
    stamp_card_id: baseCard.id,
    location_id: null,
  };

  const otherUserId = 'a1b2c3d4-0000-0000-0000-000000000099';
  const otherCardId = 'a1b2c3d4-0000-0000-0000-000000000098';

  beforeEach(() => {
    mockClient = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
    mockPool = { connect: vi.fn().mockResolvedValue(mockClient) };

    stampCardEventDAO = {
      createStampCardEvent: vi.fn().mockResolvedValue({ id: 'event-1', type: 'stamp_added' }),
      getStampCardEventByRequestID: vi.fn().mockResolvedValue(null),
      getStampCardEventsByStampCardID: vi.fn(),
      getAllStampCardEventsByUserID: vi.fn(),
      getAllStampCardEvents: vi.fn(),
    } as unknown as StampCardEventDAO;

    stampCardDAO = {
      getStampCardByID: vi.fn().mockResolvedValue(baseCard),
      updateStampCardByID: vi.fn().mockResolvedValue(baseCard),
      createStampCard: vi.fn(),
      getAllStampCards: vi.fn(),
      getAllStampCardsByUserID: vi.fn(),
      deleteStampCardByID: vi.fn(),
      lockStampCardByID: vi.fn().mockResolvedValue(undefined),
    } as unknown as StampCardDAO;
  });

  function service() {
    return createStampCardEventService(stampCardEventDAO, stampCardDAO, mockPool as Pool);
  }

  it('returns the existing event when request_id was already processed', async () => {
    const existing = {
      id: 'existing-event',
      user_id: baseCard.user_id,
      stamp_card_id: baseCard.id,
      location_id: null,
      type: 'stamp_added',
      quantity: 1,
    };
    (stampCardEventDAO.getStampCardEventByRequestID as any).mockResolvedValue(existing);

    const result = await service().createStampCardEvent({
      ...baseFields,
      request_id: 'req-1',
      type: 'stamp_added',
      quantity: 1,
    });

    expect(result).toBe(existing);
    expect(stampCardDAO.getStampCardByID).not.toHaveBeenCalled();
  });

  it("throws NotFoundError when the card doesn't exist", async () => {
    (stampCardDAO.getStampCardByID as any).mockResolvedValue(null);

    await expect(
      service().createStampCardEvent({
        ...baseFields,
        request_id: 'req-2',
        type: 'stamp_added',
        quantity: 1,
      }),
    ).rejects.toThrow(NotFoundError);
  });

  describe('stamp_added', () => {
    it('rejects on completed/redeemed/expired/cancelled cards', async () => {
      for (const status of ['completed', 'redeemed', 'expired', 'cancelled'] as const) {
        (stampCardDAO.getStampCardByID as any).mockResolvedValue({ ...baseCard, status });

        await expect(
          service().createStampCardEvent({
            ...baseFields,
            request_id: `req-${status}`,
            type: 'stamp_added',
            quantity: 1,
          }),
        ).rejects.toThrow(ValidationError);
      }
    });

    it('marks the card completed when it reaches stamps_needed exactly, without writing stamps_acquired', async () => {
      (stampCardDAO.getStampCardByID as any).mockResolvedValue({ ...baseCard, stamps_acquired: 9 });

      await service().createStampCardEvent({
        ...baseFields,
        request_id: 'req-3',
        type: 'stamp_added',
        quantity: 1,
      });

      expect(stampCardDAO.updateStampCardByID).toHaveBeenCalledWith(
        baseCard.id,
        { status: 'completed' },
        mockClient,
      );
    });

    it('creates an overflow card seeded only by its own event, with no stamps_acquired on insert', async () => {
      (stampCardDAO.getStampCardByID as any).mockResolvedValue({ ...baseCard, stamps_acquired: 9 });
      (stampCardDAO.createStampCard as any).mockResolvedValue({ id: 'overflow-card' });

      await service().createStampCardEvent({
        ...baseFields,
        request_id: 'req-4',
        type: 'stamp_added',
        quantity: 4,
      });

      const createCardArgs = (stampCardDAO.createStampCard as any).mock.calls[0][0];
      expect(createCardArgs).not.toHaveProperty('stamps_acquired');
      expect(createCardArgs).toMatchObject({
        stamps_needed: baseCard.stamps_needed,
        status: 'active',
      });

      expect(stampCardEventDAO.createStampCardEvent).toHaveBeenCalledTimes(2);
      expect(stampCardEventDAO.createStampCardEvent).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          stamp_card_id: 'overflow-card',
          type: 'stamp_added',
          quantity: 3,
        }),
        mockClient,
      );
      expect(stampCardEventDAO.createStampCardEvent).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ stamp_card_id: baseCard.id, type: 'stamp_added', quantity: 1 }),
        mockClient,
      );
    });
  });

  describe('stamp_removed', () => {
    it('rejects on redeemed/expired/cancelled cards', async () => {
      for (const status of ['redeemed', 'expired', 'cancelled'] as const) {
        (stampCardDAO.getStampCardByID as any).mockResolvedValue({ ...baseCard, status });

        await expect(
          service().createStampCardEvent({
            ...baseFields,
            request_id: `req-rm-${status}`,
            type: 'stamp_removed',
            quantity: 1,
          }),
        ).rejects.toThrow(ValidationError);
      }
    });

    it('allows removal on a completed card and reverts status to active, without writing stamps_acquired', async () => {
      (stampCardDAO.getStampCardByID as any).mockResolvedValue({
        ...baseCard,
        status: 'completed',
        stamps_acquired: 10,
      });

      await service().createStampCardEvent({
        ...baseFields,
        request_id: 'req-6',
        type: 'stamp_removed',
        quantity: 2,
      });

      expect(stampCardDAO.updateStampCardByID).toHaveBeenCalledWith(
        baseCard.id,
        { status: 'active' },
        mockClient,
      );
    });

    it('rejects removal that would go below 0', async () => {
      (stampCardDAO.getStampCardByID as any).mockResolvedValue({ ...baseCard, stamps_acquired: 2 });

      await expect(
        service().createStampCardEvent({
          ...baseFields,
          request_id: 'req-7',
          type: 'stamp_removed',
          quantity: 5,
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  describe('reward_redeemed', () => {
    it('sets status redeemed WITHOUT touching stamps_acquired — stamps stay on the card', async () => {
      (stampCardDAO.getStampCardByID as any).mockResolvedValue({
        ...baseCard,
        status: 'completed',
        stamps_acquired: 10,
      });

      await service().createStampCardEvent({
        ...baseFields,
        request_id: 'req-8',
        type: 'reward_redeemed',
        quantity: 0,
      });

      expect(stampCardDAO.updateStampCardByID).toHaveBeenCalledWith(
        baseCard.id,
        { status: 'redeemed' },
        mockClient,
      );
    });

    it('rejects redeeming a card that is not completed', async () => {
      for (const status of ['active', 'redeemed', 'expired', 'cancelled'] as const) {
        (stampCardDAO.getStampCardByID as any).mockResolvedValue({ ...baseCard, status });

        await expect(
          service().createStampCardEvent({
            ...baseFields,
            request_id: `req-redeem-${status}`,
            type: 'reward_redeemed',
            quantity: 0,
          }),
        ).rejects.toThrow(ValidationError);
      }

      expect(stampCardDAO.updateStampCardByID).not.toHaveBeenCalled();
    });
  });

  it('card_expired sets status expired without touching stamps_acquired', async () => {
    await service().createStampCardEvent({
      ...baseFields,
      request_id: 'req-9',
      type: 'card_expired',
      quantity: 0,
    });

    expect(stampCardDAO.updateStampCardByID).toHaveBeenCalledWith(
      baseCard.id,
      { status: 'expired' },
      mockClient,
    );
  });

  it('card_deleted sets status cancelled', async () => {
    await service().createStampCardEvent({
      ...baseFields,
      request_id: 'req-10',
      type: 'card_deleted',
      quantity: 0,
    });

    expect(stampCardDAO.updateStampCardByID).toHaveBeenCalledWith(
      baseCard.id,
      { status: 'cancelled' },
      mockClient,
    );
  });

  describe('ownership', () => {
    const input = {
      ...baseFields,
      request_id: 'req-own',
      type: 'stamp_added' as const,
      quantity: 1,
    };

    it("throws NotFoundError and writes nothing for another user's card", async () => {
      await expect(
        service().createStampCardEvent({ ...input, user_id: otherUserId }),
      ).rejects.toThrow(NotFoundError);

      expect(stampCardEventDAO.createStampCardEvent).not.toHaveBeenCalled();
      expect(stampCardDAO.updateStampCardByID).not.toHaveBeenCalled();
    });

    it('gives the same message for a missing card and a card owned by someone else', async () => {
      const notYours = await service()
        .createStampCardEvent({ ...input, user_id: otherUserId })
        .catch((e) => e);
      (stampCardDAO.getStampCardByID as any).mockResolvedValue(null);
      const missing = await service()
        .createStampCardEvent(input)
        .catch((e) => e);

      expect(notYours.message).toBe(missing.message);
    });

    it('rejects a replayed request_id that belongs to another user', async () => {
      (stampCardEventDAO.getStampCardEventByRequestID as any).mockResolvedValue({
        id: 'theirs',
        user_id: otherUserId,
        stamp_card_id: baseCard.id,
      });

      await expect(service().createStampCardEvent(input)).rejects.toThrow(ValidationError);
      expect(stampCardEventDAO.createStampCardEvent).not.toHaveBeenCalled();
    });

    it('rejects a replayed request_id that belongs to a different card', async () => {
      (stampCardEventDAO.getStampCardEventByRequestID as any).mockResolvedValue({
        id: 'other-card-event',
        user_id: baseCard.user_id,
        stamp_card_id: otherCardId,
      });

      await expect(service().createStampCardEvent(input)).rejects.toThrow(ValidationError);
    });
  });

  describe('getStampCardEventsByStampCardID', () => {
    it('returns events for the card owner', async () => {
      (stampCardEventDAO.getStampCardEventsByStampCardID as any).mockResolvedValue([{ id: 'e1' }]);
      const result = await service().getStampCardEventsByStampCardID(baseCard.id, baseCard.user_id);
      expect(result).toEqual([{ id: 'e1' }]);
    });

    it("throws NotFoundError for another user's card, without reading events", async () => {
      await expect(
        service().getStampCardEventsByStampCardID(baseCard.id, otherUserId),
      ).rejects.toThrow(NotFoundError);
      expect(stampCardEventDAO.getStampCardEventsByStampCardID).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the card doesn't exist", async () => {
      (stampCardDAO.getStampCardByID as any).mockResolvedValue(null);
      await expect(
        service().getStampCardEventsByStampCardID(baseCard.id, baseCard.user_id),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe('getStampCardEventByRequestID', () => {
    const reqId = 'a1b2c3d4-0000-0000-0000-0000000000aa';
    const event = { id: 'e1', user_id: baseCard.user_id, stamp_card_id: baseCard.id };

    beforeEach(() => {
      (stampCardEventDAO.getStampCardEventByRequestID as any).mockResolvedValue(event);
    });

    it('returns the event for the matching user and card', async () => {
      expect(
        await service().getStampCardEventByRequestID(reqId, baseCard.id, baseCard.user_id),
      ).toBe(event);
    });

    it('returns null for another user', async () => {
      expect(
        await service().getStampCardEventByRequestID(reqId, baseCard.id, otherUserId),
      ).toBeNull();
    });

    it('returns null when the event is on a different card', async () => {
      expect(
        await service().getStampCardEventByRequestID(reqId, otherCardId, baseCard.user_id),
      ).toBeNull();
    });

    it('returns null when no event exists', async () => {
      (stampCardEventDAO.getStampCardEventByRequestID as any).mockResolvedValue(null);
      expect(
        await service().getStampCardEventByRequestID(reqId, baseCard.id, baseCard.user_id),
      ).toBeNull();
    });
  });

  describe('quantity validation', () => {
    for (const type of ['stamp_added', 'stamp_removed'] as const) {
      it.each([0, -1, 1.5, NaN, Infinity, '3'])(
        `rejects %s as the quantity for ${type}`,
        async (quantity) => {
          await expect(
            service().createStampCardEvent({
              ...baseFields,
              request_id: `req-q-${type}`,
              type,
              quantity: quantity as any,
            }),
          ).rejects.toThrow(ValidationError);

          expect(mockPool.connect).not.toHaveBeenCalled();
          expect(stampCardEventDAO.createStampCardEvent).not.toHaveBeenCalled();
        },
      );
    }

    for (const type of ['reward_redeemed', 'card_expired', 'card_deleted'] as const) {
      it.each([1, -1, 0.5])(`rejects %s as the quantity for ${type}`, async (quantity) => {
        await expect(
          service().createStampCardEvent({
            ...baseFields,
            request_id: `req-q0-${type}`,
            type,
            quantity,
          }),
        ).rejects.toThrow(ValidationError);

        expect(mockPool.connect).not.toHaveBeenCalled();
      });
    }
  });

  describe('locking', () => {
    it("locks the owner's card row before the idempotency lookup", async () => {
      await service().createStampCardEvent({
        ...baseFields,
        request_id: 'req-lock',
        type: 'stamp_added',
        quantity: 1,
      });

      expect(stampCardDAO.lockStampCardByID).toHaveBeenCalledWith(
        baseCard.id,
        baseCard.user_id,
        mockClient,
      );

      const lockOrder = (stampCardDAO.lockStampCardByID as any).mock.invocationCallOrder[0];
      const lookupOrder = (stampCardEventDAO.getStampCardEventByRequestID as any).mock
        .invocationCallOrder[0];
      expect(lockOrder).toBeLessThan(lookupOrder);
    });

    it('turns a request_id unique-index conflict into a ValidationError', async () => {
      (stampCardEventDAO.createStampCardEvent as any).mockRejectedValue(
        Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'stamp_card_events_request_id_idx',
        }),
      );
      // first lookup (inside the transaction) finds nothing; the re-fetch finds the
      // winner, which belongs to a different card
      (stampCardEventDAO.getStampCardEventByRequestID as any)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'winner',
          user_id: baseCard.user_id,
          stamp_card_id: 'other-card',
        });

      await expect(
        service().createStampCardEvent({
          ...baseFields,
          request_id: 'req-conflict',
          type: 'stamp_added',
          quantity: 1,
        }),
      ).rejects.toThrow(ValidationError);
    });

    it('does not swallow other errors', async () => {
      (stampCardEventDAO.createStampCardEvent as any).mockRejectedValue(new Error('boom'));

      await expect(
        service().createStampCardEvent({
          ...baseFields,
          request_id: 'req-boom',
          type: 'stamp_added',
          quantity: 1,
        }),
      ).rejects.toThrow('boom');
    });
  });

  describe('idempotency payload', () => {
    const original = {
      id: 'existing-event',
      user_id: baseCard.user_id,
      stamp_card_id: baseCard.id,
      location_id: null,
      type: 'stamp_added',
      quantity: 3,
    };

    beforeEach(() => {
      (stampCardEventDAO.getStampCardEventByRequestID as any).mockResolvedValue(original);
    });

    it('returns the original for a matching replay', async () => {
      const result = await service().createStampCardEvent({
        ...baseFields,
        request_id: 'req-p1',
        type: 'stamp_added',
        quantity: 3,
      });
      expect(result).toBe(original);
      expect(stampCardEventDAO.createStampCardEvent).not.toHaveBeenCalled();
    });

    it('accepts a stamp_added replay whose stored quantity was clipped by the fill amount', async () => {
      const result = await service().createStampCardEvent({
        ...baseFields,
        request_id: 'req-p2',
        type: 'stamp_added',
        quantity: 7,
      });
      expect(result).toBe(original);
    });

    it.each([
      ['a different type', { type: 'stamp_removed', quantity: 3 }],
      ['a smaller quantity than was stored', { type: 'stamp_added', quantity: 2 }],
      ['a different location', { type: 'stamp_added', quantity: 3, location_id: 'loc-2' }],
    ])('throws ConflictError for %s', async (_label, change) => {
      await expect(
        service().createStampCardEvent({
          ...baseFields,
          request_id: 'req-p3',
          ...change,
        } as any),
      ).rejects.toThrow(ConflictError);
      expect(stampCardEventDAO.createStampCardEvent).not.toHaveBeenCalled();
    });

    it('requires an exact quantity match for stamp_removed', async () => {
      (stampCardEventDAO.getStampCardEventByRequestID as any).mockResolvedValue({
        ...original,
        type: 'stamp_removed',
        quantity: 3,
      });
      await expect(
        service().createStampCardEvent({
          ...baseFields,
          request_id: 'req-p4',
          type: 'stamp_removed',
          quantity: 4,
        }),
      ).rejects.toThrow(ConflictError);
    });
  });
});

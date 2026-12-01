import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createGiftCardEventService } from '../../services/giftCardEvent.service';
import type { GiftCardDAO, GiftCardEventDAO } from '../../dao';
import type { Pool, PoolClient } from 'pg';
import { ValidationError, NotFoundError, ConflictError } from '../../utils/validators';

describe('giftCardEventService.createGiftCardEvent', () => {
  let mockClient: Partial<PoolClient>;
  let mockPool: Partial<Pool>;
  let giftCardDAO: GiftCardDAO;
  let giftCardEventDAO: GiftCardEventDAO;

  const baseCard = {
    id: 'a1b2c3d4-0000-0000-0000-000000000008',
    user_id: 'a1b2c3d4-0000-0000-0000-000000000005',
    business_id: 'a1b2c3d4-0000-0000-0000-000000000001',
    nickname: null,
    current_balance: 50.0,
    currency: 'CAD',
    status: 'active' as const,
  };

  const baseFields = {
    user_id: baseCard.user_id,
    gift_card_id: baseCard.id,
    location_id: null,
  };

  const otherUserId = 'a1b2c3d4-0000-0000-0000-000000000099';
  const otherCardId = 'a1b2c3d4-0000-0000-0000-000000000098';

  beforeEach(() => {
    mockClient = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
    mockPool = { connect: vi.fn().mockResolvedValue(mockClient) };

    giftCardEventDAO = {
      createGiftCardEvent: vi.fn().mockResolvedValue({ id: 'event-1', type: 'balance_added' }),
      getGiftCardEventByRequestID: vi.fn().mockResolvedValue(null),
      getGiftCardEventsByGiftCardID: vi.fn(),
      getAllGiftCardEventsByUserID: vi.fn(),
      getAllGiftCardEvents: vi.fn(),
    } as unknown as GiftCardEventDAO;

    giftCardDAO = {
      getGiftCardByID: vi.fn().mockResolvedValue(baseCard),
      updateGiftCardByID: vi.fn().mockResolvedValue(baseCard),
      createGiftCard: vi.fn(),
      getAllGiftCards: vi.fn(),
      getAllGiftCardsByUserID: vi.fn(),
      deleteGiftCardByID: vi.fn(),
      lockGiftCardByID: vi.fn().mockResolvedValue(undefined),
    } as unknown as GiftCardDAO;
  });

  function service() {
    return createGiftCardEventService(giftCardEventDAO, giftCardDAO, mockPool as Pool);
  }

  it('returns the existing event when request_id was already processed', async () => {
    const existing = {
      id: 'existing-event',
      user_id: baseCard.user_id,
      gift_card_id: baseCard.id,
      location_id: null,
      type: 'balance_added',
      amount: 10.0,
    };
    (giftCardEventDAO.getGiftCardEventByRequestID as any).mockResolvedValue(existing);

    const result = await service().createGiftCardEvent({
      ...baseFields,
      request_id: 'req-1',
      type: 'balance_added',
      amount: 10.0,
    });

    expect(result).toBe(existing);
    expect(giftCardDAO.getGiftCardByID).not.toHaveBeenCalled();
  });

  it("throws NotFoundError when the card doesn't exist", async () => {
    (giftCardDAO.getGiftCardByID as any).mockResolvedValue(null);

    await expect(
      service().createGiftCardEvent({
        ...baseFields,
        request_id: 'req-2',
        type: 'balance_added',
        amount: 10.0,
      }),
    ).rejects.toThrow(NotFoundError);
  });

  describe('balance_added', () => {
    it('rejects on expired/cancelled cards', async () => {
      for (const status of ['expired', 'cancelled'] as const) {
        (giftCardDAO.getGiftCardByID as any).mockResolvedValue({ ...baseCard, status });

        await expect(
          service().createGiftCardEvent({
            ...baseFields,
            request_id: `req-${status}`,
            type: 'balance_added',
            amount: 10.0,
          }),
        ).rejects.toThrow(ValidationError);
      }
    });

    it('succeeds and updates only status when the card can accept the amount', async () => {
      await service().createGiftCardEvent({
        ...baseFields,
        request_id: 'req-3',
        type: 'balance_added',
        amount: 15.0,
      });

      expect(giftCardDAO.updateGiftCardByID).toHaveBeenCalledWith(
        baseCard.id,
        { status: 'active' },
        mockClient,
      );
    });
  });

  describe('balance_redeemed', () => {
    it('rejects on expired/cancelled cards', async () => {
      for (const status of ['expired', 'cancelled'] as const) {
        (giftCardDAO.getGiftCardByID as any).mockResolvedValue({ ...baseCard, status });

        await expect(
          service().createGiftCardEvent({
            ...baseFields,
            request_id: `req-rd-${status}`,
            type: 'balance_redeemed',
            amount: 10.0,
          }),
        ).rejects.toThrow(ValidationError);
      }
    });

    it('succeeds and updates only status when there is enough balance', async () => {
      await service().createGiftCardEvent({
        ...baseFields,
        request_id: 'req-4',
        type: 'balance_redeemed',
        amount: 20.0,
      });

      expect(giftCardDAO.updateGiftCardByID).toHaveBeenCalledWith(
        baseCard.id,
        { status: 'active' },
        mockClient,
      );
    });

    it('allows redeeming the full balance down to exactly 0', async () => {
      await service().createGiftCardEvent({
        ...baseFields,
        request_id: 'req-5',
        type: 'balance_redeemed',
        amount: 50.0,
      });

      expect(giftCardDAO.updateGiftCardByID).toHaveBeenCalledWith(
        baseCard.id,
        { status: 'active' },
        mockClient,
      );
    });

    it('rejects redemption that would go below 0', async () => {
      await expect(
        service().createGiftCardEvent({
          ...baseFields,
          request_id: 'req-6',
          type: 'balance_redeemed',
          amount: 999.0,
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  it('card_expired sets status expired', async () => {
    await service().createGiftCardEvent({
      ...baseFields,
      request_id: 'req-7',
      type: 'card_expired',
      amount: 0,
    });

    expect(giftCardDAO.updateGiftCardByID).toHaveBeenCalledWith(
      baseCard.id,
      { status: 'expired' },
      mockClient,
    );
  });

  it('card_deleted sets status cancelled', async () => {
    await service().createGiftCardEvent({
      ...baseFields,
      request_id: 'req-8',
      type: 'card_deleted',
      amount: 0,
    });

    expect(giftCardDAO.updateGiftCardByID).toHaveBeenCalledWith(
      baseCard.id,
      { status: 'cancelled' },
      mockClient,
    );
  });

  describe('amount validation', () => {
    const invalidAmounts = [0, -5, NaN, Infinity, '10'];

    for (const type of ['balance_added', 'balance_redeemed'] as const) {
      it.each(invalidAmounts)(`rejects %s as the amount for ${type}`, async (amount) => {
        await expect(
          service().createGiftCardEvent({
            ...baseFields,
            request_id: `req-amt-${type}`,
            type,
            amount: amount as any,
          }),
        ).rejects.toThrow(ValidationError);

        // validation runs before the transaction opens and before any DB work
        expect(mockPool.connect).not.toHaveBeenCalled();
        expect(giftCardEventDAO.createGiftCardEvent).not.toHaveBeenCalled();
      });
    }

    for (const type of ['card_expired', 'card_deleted'] as const) {
      it.each([1, -1, 0.01, NaN])(`rejects %s as the amount for ${type}`, async (amount) => {
        await expect(
          service().createGiftCardEvent({
            ...baseFields,
            request_id: `req-a0-${type}`,
            type,
            amount,
          }),
        ).rejects.toThrow(ValidationError);

        expect(mockPool.connect).not.toHaveBeenCalled();
      });
    }
  });

  describe('executor passthrough', () => {
    it('uses a passed-in executor instead of opening its own transaction', async () => {
      const externalClient: Partial<PoolClient> = {
        query: vi.fn().mockResolvedValue({ rows: [] }),
        release: vi.fn(),
      };

      await service().createGiftCardEvent(
        { ...baseFields, request_id: 'req-9', type: 'balance_added', amount: 5.0 },
        externalClient as PoolClient,
      );

      expect(mockPool.connect).not.toHaveBeenCalled();
      expect(giftCardDAO.updateGiftCardByID).toHaveBeenCalledWith(
        baseCard.id,
        { status: 'active' },
        externalClient,
      );
    });
  });

  describe('ownership', () => {
    const input = {
      ...baseFields,
      request_id: 'req-own',
      type: 'balance_added' as const,
      amount: 10,
    };

    it("throws NotFoundError and writes nothing for another user's card", async () => {
      await expect(
        service().createGiftCardEvent({ ...input, user_id: otherUserId }),
      ).rejects.toThrow(NotFoundError);

      expect(giftCardEventDAO.createGiftCardEvent).not.toHaveBeenCalled();
      expect(giftCardDAO.updateGiftCardByID).not.toHaveBeenCalled();
    });

    it('gives the same message for a missing card and a card owned by someone else', async () => {
      const notYours = await service()
        .createGiftCardEvent({ ...input, user_id: otherUserId })
        .catch((e) => e);
      (giftCardDAO.getGiftCardByID as any).mockResolvedValue(null);
      const missing = await service()
        .createGiftCardEvent(input)
        .catch((e) => e);

      expect(notYours.message).toBe(missing.message);
    });

    it('rejects a replayed request_id that belongs to another user', async () => {
      (giftCardEventDAO.getGiftCardEventByRequestID as any).mockResolvedValue({
        id: 'theirs',
        user_id: otherUserId,
        gift_card_id: baseCard.id,
      });

      await expect(service().createGiftCardEvent(input)).rejects.toThrow(ValidationError);
      expect(giftCardEventDAO.createGiftCardEvent).not.toHaveBeenCalled();
    });

    it('rejects a replayed request_id that belongs to a different card', async () => {
      (giftCardEventDAO.getGiftCardEventByRequestID as any).mockResolvedValue({
        id: 'other-card-event',
        user_id: baseCard.user_id,
        gift_card_id: otherCardId,
      });

      await expect(service().createGiftCardEvent(input)).rejects.toThrow(ValidationError);
    });
  });

  describe('getGiftCardEventsByGiftCardID', () => {
    it('returns events for the card owner', async () => {
      (giftCardEventDAO.getGiftCardEventsByGiftCardID as any).mockResolvedValue([{ id: 'e1' }]);
      const result = await service().getGiftCardEventsByGiftCardID(baseCard.id, baseCard.user_id);
      expect(result).toEqual([{ id: 'e1' }]);
    });

    it("throws NotFoundError for another user's card, without reading events", async () => {
      await expect(
        service().getGiftCardEventsByGiftCardID(baseCard.id, otherUserId),
      ).rejects.toThrow(NotFoundError);
      expect(giftCardEventDAO.getGiftCardEventsByGiftCardID).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the card doesn't exist", async () => {
      (giftCardDAO.getGiftCardByID as any).mockResolvedValue(null);
      await expect(
        service().getGiftCardEventsByGiftCardID(baseCard.id, baseCard.user_id),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe('getGiftCardEventByRequestID', () => {
    const reqId = 'a1b2c3d4-0000-0000-0000-0000000000aa';
    const event = { id: 'e1', user_id: baseCard.user_id, gift_card_id: baseCard.id };

    beforeEach(() => {
      (giftCardEventDAO.getGiftCardEventByRequestID as any).mockResolvedValue(event);
    });

    it('returns the event for the matching user and card', async () => {
      expect(
        await service().getGiftCardEventByRequestID(reqId, baseCard.id, baseCard.user_id),
      ).toBe(event);
    });

    it('returns null for another user', async () => {
      expect(
        await service().getGiftCardEventByRequestID(reqId, baseCard.id, otherUserId),
      ).toBeNull();
    });

    it('returns null when the event is on a different card', async () => {
      expect(
        await service().getGiftCardEventByRequestID(reqId, otherCardId, baseCard.user_id),
      ).toBeNull();
    });

    it('returns null when no event exists', async () => {
      (giftCardEventDAO.getGiftCardEventByRequestID as any).mockResolvedValue(null);
      expect(
        await service().getGiftCardEventByRequestID(reqId, baseCard.id, baseCard.user_id),
      ).toBeNull();
    });
  });
  describe('locking', () => {
    it("locks the owner's card row before the idempotency lookup", async () => {
      await service().createGiftCardEvent({
        ...baseFields,
        request_id: 'req-lock',
        type: 'balance_added',
        amount: 12.0,
      });

      expect(giftCardDAO.lockGiftCardByID).toHaveBeenCalledWith(
        baseCard.id,
        baseCard.user_id,
        mockClient,
      );

      const lockOrder = (giftCardDAO.lockGiftCardByID as any).mock.invocationCallOrder[0];
      const lookupOrder = (giftCardEventDAO.getGiftCardEventByRequestID as any).mock
        .invocationCallOrder[0];
      expect(lockOrder).toBeLessThan(lookupOrder);
    });

    it('turns a request_id unique-index conflict into a ValidationError', async () => {
      (giftCardEventDAO.createGiftCardEvent as any).mockRejectedValue(
        Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'gift_card_events_request_id_idx',
        }),
      );
      // first lookup (inside the transaction) finds nothing; the re-fetch finds the
      // winner, which belongs to a different card
      (giftCardEventDAO.getGiftCardEventByRequestID as any)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'winner',
          user_id: baseCard.user_id,
          gift_card_id: 'other-card',
        });

      await expect(
        service().createGiftCardEvent({
          ...baseFields,
          request_id: 'req-conflict',
          type: 'balance_added',
          amount: 12.0,
        }),
      ).rejects.toThrow(ValidationError);
    });

    it('does not swallow other errors', async () => {
      (giftCardEventDAO.createGiftCardEvent as any).mockRejectedValue(new Error('boom'));

      await expect(
        service().createGiftCardEvent({
          ...baseFields,
          request_id: 'req-boom',
          type: 'balance_added',
          amount: 12.0,
        }),
      ).rejects.toThrow('boom');
    });
  });

  describe('idempotency payload', () => {
    const original = {
      id: 'existing-event',
      user_id: baseCard.user_id,
      gift_card_id: baseCard.id,
      location_id: null,
      type: 'balance_added',
      amount: 0.3,
    };

    beforeEach(() => {
      (giftCardEventDAO.getGiftCardEventByRequestID as any).mockResolvedValue(original);
    });

    it('returns the original for a matching replay, comparing in cents', async () => {
      const result = await service().createGiftCardEvent({
        ...baseFields,
        request_id: 'req-p1',
        type: 'balance_added',
        amount: 0.1 + 0.2, // 0.30000000000000004
      });
      expect(result).toBe(original);
    });

    it.each([
      ['a different amount', { type: 'balance_added', amount: 0.31 }],
      ['a different type', { type: 'balance_redeemed', amount: 0.3 }],
      ['a different location', { type: 'balance_added', amount: 0.3, location_id: 'loc-2' }],
    ])('throws ConflictError for %s', async (_label, change) => {
      await expect(
        service().createGiftCardEvent({
          ...baseFields,
          request_id: 'req-p2',
          ...change,
        } as any),
      ).rejects.toThrow(ConflictError);
      expect(giftCardEventDAO.createGiftCardEvent).not.toHaveBeenCalled();
    });
  });
});

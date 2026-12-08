import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createGiftCardService } from '../../services/giftCard.service';
import type { GiftCardDAO, UserDAO, BusinessDAO } from '../../dao';
import type { GiftCardEventService } from '../../services/giftCardEvent.service';
import type { PrivateBusinessService } from '../../services/privateBusiness.service';
import { ConflictError, NotFoundError, ValidationError } from '../../utils/validators';
import type { Pool, PoolClient } from 'pg';

describe('giftCardService.createGiftCard with new_business', () => {
  let giftCardDAO: GiftCardDAO;
  let userDAO: UserDAO;
  let businessDAO: BusinessDAO;
  let privateBusinessService: PrivateBusinessService;
  let giftCardEventService: GiftCardEventService;
  let mockClient: Partial<PoolClient>;
  let mockPool: Partial<Pool>;

  const userId = 'a1b2c3d4-0000-0000-0000-000000000005';
  const businessId = 'a1b2c3d4-0000-0000-0000-000000000001';
  const newBusiness = {
    name: "Joe's Cafe",
    type: 'cafe' as const,
    address: '1 Main St',
    lat: 49.28,
    lng: -123.12,
  };
  const base = {
    user_id: userId,
    nickname: null,
    notes: null,
    currency: 'CAD',
    amount: 30,
    request_id: 'req-1',
  };

  beforeEach(() => {
    mockClient = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
    mockPool = { connect: vi.fn().mockResolvedValue(mockClient) };

    giftCardDAO = {
      createGiftCard: vi.fn().mockResolvedValue({ id: 'card-1', business_id: 'new-b' }),
      getGiftCardByID: vi.fn(),
    } as unknown as GiftCardDAO;
    userDAO = { getUserByID: vi.fn().mockResolvedValue({ id: userId }) } as unknown as UserDAO;
    businessDAO = {
      getBusinessByID: vi.fn().mockResolvedValue({ id: businessId }),
    } as unknown as BusinessDAO;
    privateBusinessService = {
      createPrivateBusinessWithLocation: vi
        .fn()
        .mockResolvedValue({ business: { id: 'new-b' }, location: { id: 'new-l' } }),
    } as unknown as PrivateBusinessService;
    giftCardEventService = {
      createGiftCardEvent: vi.fn().mockResolvedValue({ id: 'event-1' }),
      getOwnedGiftCardEventByRequestID: vi.fn().mockResolvedValue(null),
    } as unknown as GiftCardEventService;
  });

  function service() {
    return createGiftCardService(
      giftCardDAO,
      userDAO,
      businessDAO,
      privateBusinessService,
      giftCardEventService,
      mockPool as Pool,
    );
  }

  it('creates business, card and seed event on the same transaction client', async () => {
    const result = await service().createGiftCard({ ...base, new_business: newBusiness } as any);

    expect(result).toMatchObject({ id: 'card-1', current_balance: 30 });
    expect(privateBusinessService.createPrivateBusinessWithLocation).toHaveBeenCalledWith(
      userId,
      newBusiness,
      mockClient,
    );

    const [cardFields, cardExecutor] = (giftCardDAO.createGiftCard as any).mock.calls[0];
    expect(cardFields).toMatchObject({ business_id: 'new-b', status: 'active' });
    expect(cardFields).not.toHaveProperty('new_business');
    expect(cardFields).not.toHaveProperty('amount');
    expect(cardExecutor).toBe(mockClient);

    expect(giftCardEventService.createGiftCardEvent).toHaveBeenCalledWith(
      expect.objectContaining({ gift_card_id: 'card-1', type: 'balance_added', amount: 30 }),
      mockClient,
    );
    expect(mockClient.query).toHaveBeenCalledWith('COMMIT');
  });

  it('rolls back and creates no card when the duplicate guard throws', async () => {
    (privateBusinessService.createPrivateBusinessWithLocation as any).mockRejectedValue(
      new ConflictError('duplicate', { existing_business: { id: 'x' } }),
    );

    await expect(
      service().createGiftCard({ ...base, new_business: newBusiness } as any),
    ).rejects.toThrow(ConflictError);

    expect(giftCardDAO.createGiftCard).not.toHaveBeenCalled();
    expect(giftCardEventService.createGiftCardEvent).not.toHaveBeenCalled();
    expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
  });

  it('rolls back when the seed event fails after the business and card were created', async () => {
    (giftCardEventService.createGiftCardEvent as any).mockRejectedValue(
      new Error('forced failure'),
    );

    await expect(
      service().createGiftCard({ ...base, new_business: newBusiness } as any),
    ).rejects.toThrow('forced failure');

    expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
  });

  describe('exactly one of business_id / new_business', () => {
    const cases: Array<[string, object]> = [
      ['both provided', { business_id: businessId, new_business: newBusiness }],
      ['neither provided', {}],
      ['new_business is a string', { new_business: 'Joe' }],
      ['new_business is an array', { new_business: [newBusiness] }],
    ];

    it.each(cases)('rejects when %s', async (_label, extra) => {
      await expect(service().createGiftCard({ ...base, ...extra } as any)).rejects.toThrow(
        ValidationError,
      );

      expect(userDAO.getUserByID).not.toHaveBeenCalled();
      expect(privateBusinessService.createPrivateBusinessWithLocation).not.toHaveBeenCalled();
      expect(mockPool.connect).not.toHaveBeenCalled();
    });
  });

  it('throws NotFoundError for an unknown user before creating anything', async () => {
    (userDAO.getUserByID as any).mockResolvedValue(null);

    await expect(
      service().createGiftCard({ ...base, new_business: newBusiness } as any),
    ).rejects.toThrow(NotFoundError);
    expect(mockPool.connect).not.toHaveBeenCalled();
  });

  describe('replaying a new_business request', () => {
    const existingEvent = {
      id: 'event-1',
      gift_card_id: 'card-1',
      user_id: userId,
      type: 'balance_added',
      amount: 30,
      location_id: null,
    };
    const originalCard = { id: 'card-1', business_id: 'new-b' };

    beforeEach(() => {
      (giftCardEventService.getOwnedGiftCardEventByRequestID as any).mockResolvedValue(
        existingEvent,
      );
      (giftCardDAO.getGiftCardByID as any).mockResolvedValue(originalCard);
    });

    it("returns the original card when the card's business is the user's own with the same name and type", async () => {
      (businessDAO.getBusinessByID as any).mockResolvedValue({
        id: 'new-b',
        name: "  joe's   CAFE ",
        type: 'cafe',
        owner_user_id: userId,
      });

      const result = await service().createGiftCard({ ...base, new_business: newBusiness } as any);

      expect(result).toBe(originalCard);
      expect(privateBusinessService.createPrivateBusinessWithLocation).not.toHaveBeenCalled();
      expect(mockPool.connect).not.toHaveBeenCalled();
    });

    it.each([
      [
        'a different name',
        { id: 'new-b', name: 'Other Cafe', type: 'cafe', owner_user_id: userId },
      ],
      [
        'a different type',
        { id: 'new-b', name: "Joe's Cafe", type: 'retail', owner_user_id: userId },
      ],
      ['a public business', { id: 'new-b', name: "Joe's Cafe", type: 'cafe', owner_user_id: null }],
    ])('is a ConflictError when the card business is %s', async (_label, business) => {
      (businessDAO.getBusinessByID as any).mockResolvedValue(business);

      await expect(
        service().createGiftCard({ ...base, new_business: newBusiness } as any),
      ).rejects.toThrow(ConflictError);
      expect(mockPool.connect).not.toHaveBeenCalled();
    });
  });

  it('keeps the existing-business path off the private business service and the new-business logic', async () => {
    await service().createGiftCard({ ...base, business_id: businessId } as any);

    expect(privateBusinessService.createPrivateBusinessWithLocation).not.toHaveBeenCalled();
    expect(giftCardDAO.createGiftCard).toHaveBeenCalledWith(
      expect.objectContaining({ business_id: businessId, status: 'active' }),
      mockClient,
    );
  });
});

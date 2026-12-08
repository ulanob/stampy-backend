import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createStampCardService } from '../../services/stampCard.service';
import type { StampCardDAO, UserDAO, BusinessDAO } from '../../dao';
import type { PrivateBusinessService } from '../../services/privateBusiness.service';
import { ConflictError, NotFoundError, ValidationError } from '../../utils/validators';
import type { Pool, PoolClient } from 'pg';

describe('stampCardService.createStampCard with new_business', () => {
  let stampCardDAO: StampCardDAO;
  let userDAO: UserDAO;
  let businessDAO: BusinessDAO;
  let privateBusinessService: PrivateBusinessService;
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
  const base = { user_id: userId, nickname: null, notes: null, stamps_needed: 10 };

  beforeEach(() => {
    mockClient = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
    mockPool = { connect: vi.fn().mockResolvedValue(mockClient) };

    stampCardDAO = {
      createStampCard: vi.fn().mockResolvedValue({ id: 'card-1' }),
    } as unknown as StampCardDAO;
    userDAO = { getUserByID: vi.fn().mockResolvedValue({ id: userId }) } as unknown as UserDAO;
    businessDAO = {
      getBusinessByID: vi.fn().mockResolvedValue({ id: businessId }),
    } as unknown as BusinessDAO;
    privateBusinessService = {
      createPrivateBusinessWithLocation: vi
        .fn()
        .mockResolvedValue({ business: { id: 'new-b' }, location: { id: 'new-l' } }),
    } as unknown as PrivateBusinessService;
  });

  function service() {
    return createStampCardService(
      stampCardDAO,
      userDAO,
      businessDAO,
      privateBusinessService,
      mockPool as Pool,
    );
  }

  it('creates the business and the card on the same transaction client', async () => {
    const result = await service().createStampCard({ ...base, new_business: newBusiness } as any);

    expect(result).toEqual({ id: 'card-1' });
    expect(privateBusinessService.createPrivateBusinessWithLocation).toHaveBeenCalledWith(
      userId,
      newBusiness,
      mockClient,
    );

    const [cardFields, executor] = (stampCardDAO.createStampCard as any).mock.calls[0];
    expect(cardFields.business_id).toBe('new-b');
    expect(cardFields).not.toHaveProperty('new_business');
    expect(executor).toBe(mockClient);
    expect(mockClient.query).toHaveBeenCalledWith('COMMIT');
  });

  it('rolls back and creates no card when the duplicate guard throws', async () => {
    (privateBusinessService.createPrivateBusinessWithLocation as any).mockRejectedValue(
      new ConflictError('duplicate', { existing_business: { id: 'x' } }),
    );

    await expect(
      service().createStampCard({ ...base, new_business: newBusiness } as any),
    ).rejects.toThrow(ConflictError);

    expect(stampCardDAO.createStampCard).not.toHaveBeenCalled();
    expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
  });

  it('rolls back when the card insert fails after the business was created', async () => {
    (stampCardDAO.createStampCard as any).mockRejectedValue(new Error('forced failure'));

    await expect(
      service().createStampCard({ ...base, new_business: newBusiness } as any),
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
      await expect(service().createStampCard({ ...base, ...extra } as any)).rejects.toThrow(
        ValidationError,
      );

      expect(privateBusinessService.createPrivateBusinessWithLocation).not.toHaveBeenCalled();
      expect(stampCardDAO.createStampCard).not.toHaveBeenCalled();
      expect(mockPool.connect).not.toHaveBeenCalled();
    });
  });

  it('throws NotFoundError for an unknown user before creating anything', async () => {
    (userDAO.getUserByID as any).mockResolvedValue(null);

    await expect(
      service().createStampCard({ ...base, new_business: newBusiness } as any),
    ).rejects.toThrow(NotFoundError);
    expect(mockPool.connect).not.toHaveBeenCalled();
  });

  it('keeps the existing-business path off the private business service and the transaction', async () => {
    await service().createStampCard({ ...base, business_id: businessId } as any);

    expect(privateBusinessService.createPrivateBusinessWithLocation).not.toHaveBeenCalled();
    expect(mockPool.connect).not.toHaveBeenCalled();
    expect(stampCardDAO.createStampCard).toHaveBeenCalledWith(
      expect.objectContaining({ business_id: businessId }),
      mockPool,
    );
  });
});

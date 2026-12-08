import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createStampCardService } from '../../services/stampCard.service';
import type { StampCardDAO, UserDAO, BusinessDAO } from '../../dao';
import { NotFoundError, ValidationError } from '../../utils/validators';
import type { Pool } from 'pg';
import type { PrivateBusinessService } from '../../services/privateBusiness.service';

describe('stampCardService', () => {
  let stampCardDAO: StampCardDAO;
  let userDAO: UserDAO;
  let businessDAO: BusinessDAO;
  let mockPool: Partial<Pool>;
  let privateBusinessService: PrivateBusinessService;

  const validUserId = 'a1b2c3d4-0000-0000-0000-000000000005';
  const validBusinessId = 'a1b2c3d4-0000-0000-0000-000000000001';
  const validCardId = 'a1b2c3d4-0000-0000-0000-000000000006';
  const otherUserId = 'a1b2c3d4-0000-0000-0000-000000000099';

  const baseCard = {
    id: validCardId,
    user_id: validUserId,
    business_id: validBusinessId,
    nickname: null,
    notes: null,
    stamps_needed: 10,
    stamps_acquired: 0,
    status: 'active' as const,
    deleted: false,
  };

  beforeEach(() => {
    mockPool = {};

    stampCardDAO = {
      createStampCard: vi.fn().mockResolvedValue(baseCard),
      getAllStampCards: vi.fn(),
      getStampCardByID: vi.fn().mockResolvedValue(baseCard),
      getAllStampCardsByUserID: vi.fn().mockResolvedValue([baseCard]),
      updateStampCardByID: vi.fn().mockResolvedValue(baseCard),
      deleteStampCardByID: vi.fn().mockResolvedValue(undefined),
      lockStampCardByID: vi.fn().mockResolvedValue(undefined),
    } as unknown as StampCardDAO;

    userDAO = {
      getUserByID: vi.fn().mockResolvedValue({ id: validUserId }),
    } as unknown as UserDAO;

    businessDAO = {
      getBusinessByID: vi.fn().mockResolvedValue({ id: validBusinessId }),
    } as unknown as BusinessDAO;

    privateBusinessService = {
      createPrivateBusinessWithLocation: vi.fn(),
    } as unknown as PrivateBusinessService;
  });

  describe('createStampCard', () => {
    it('creates a card when the user and business both exist', async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      const result = await service.createStampCard({
        user_id: validUserId,
        business_id: validBusinessId,
        nickname: null,
        notes: null,
        stamps_needed: 10,
      } as any);

      expect(result).toEqual(baseCard);
      expect(stampCardDAO.createStampCard).toHaveBeenCalled();
    });

    it('throws NotFoundError when the user does not exist', async () => {
      (userDAO.getUserByID as any).mockResolvedValue(null);
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(
        service.createStampCard({
          user_id: validUserId,
          business_id: validBusinessId,
          nickname: null,
          notes: null,
          stamps_needed: 10,
        } as any),
      ).rejects.toThrow(NotFoundError);

      expect(stampCardDAO.createStampCard).not.toHaveBeenCalled();
    });

    it('throws NotFoundError when the business does not exist', async () => {
      (businessDAO.getBusinessByID as any).mockResolvedValue(null);
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(
        service.createStampCard({
          user_id: validUserId,
          business_id: validBusinessId,
          nickname: null,
          notes: null,
          stamps_needed: 10,
        } as any),
      ).rejects.toThrow(NotFoundError);

      expect(stampCardDAO.createStampCard).not.toHaveBeenCalled();
    });

    it('throws InvalidUUIDError for a malformed user_id', async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(
        service.createStampCard({
          user_id: 'not-a-uuid',
          business_id: validBusinessId,
          nickname: null,
          notes: null,
          stamps_needed: 10,
        } as any),
      ).rejects.toThrow();

      expect(userDAO.getUserByID).not.toHaveBeenCalled();
    });

    it('throws ValidationError when user_id is missing', async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(
        service.createStampCard({
          business_id: baseCard.business_id,
          stamps_needed: 10,
        } as any),
      ).rejects.toThrow(ValidationError);

      expect(userDAO.getUserByID).not.toHaveBeenCalled();
    });

    it('throws ValidationError when business_id is missing', async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(
        service.createStampCard({
          user_id: baseCard.user_id,
          stamps_needed: 10,
        } as any),
      ).rejects.toThrow(ValidationError);

      expect(businessDAO.getBusinessByID).not.toHaveBeenCalled();
    });

    it('throws ValidationError when stamps_needed is missing', async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(
        service.createStampCard({
          user_id: baseCard.user_id,
          business_id: baseCard.business_id,
        } as any),
      ).rejects.toThrow(ValidationError);
    });

    it.each([0, -1, 1.5, NaN, '10'])(
      'throws ValidationError for stamps_needed %s',
      async (stamps_needed) => {
        const service = createStampCardService(
          stampCardDAO,
          userDAO,
          businessDAO,
          privateBusinessService,
          mockPool as Pool,
        );

        await expect(
          service.createStampCard({
            user_id: validUserId,
            business_id: validBusinessId,
            stamps_needed,
          } as any),
        ).rejects.toThrow(ValidationError);

        expect(userDAO.getUserByID).not.toHaveBeenCalled();
        expect(stampCardDAO.createStampCard).not.toHaveBeenCalled();
      },
    );
  });

  describe('getAllStampCardsByUserId', () => {
    it('returns cards when the user exists', async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );
      const result = await service.getAllStampCardsByUserId(validUserId);
      expect(result).toEqual([baseCard]);
    });

    it('throws NotFoundError when the user does not exist', async () => {
      (userDAO.getUserByID as any).mockResolvedValue(null);
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(service.getAllStampCardsByUserId(validUserId)).rejects.toThrow(NotFoundError);
    });
  });

  describe('getStampCardByID', () => {
    it('returns the card when found', async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );
      const result = await service.getStampCardByID(validCardId, validUserId);
      expect(result).toEqual(baseCard);
    });

    it("throws NotFoundError when the card doesn't exist", async () => {
      (stampCardDAO.getStampCardByID as any).mockResolvedValue(null);
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(service.getStampCardByID(validCardId, validUserId)).rejects.toThrow(
        NotFoundError,
      );
    });
  });

  describe('updateStampCardByID', () => {
    it('returns the updated card', async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );
      const result = await service.updateStampCardByID(validCardId, validUserId, {
        nickname: 'New name',
      } as any);
      expect(result).toEqual(baseCard);
    });

    it("throws NotFoundError when the update target doesn't exist", async () => {
      (stampCardDAO.updateStampCardByID as any).mockResolvedValue(null);
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(
        service.updateStampCardByID(validCardId, validUserId, { nickname: 'New name' } as any),
      ).rejects.toThrow(NotFoundError);
    });
    it('strips stamps_needed, status and notification_time_sent from the update — safeUpdates only forwards a fixed allowlist', async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );
      await service.updateStampCardByID(validCardId, validUserId, {
        nickname: 'New name',
        stamps_needed: 999,
        status: 'cancelled',
        notification_time_sent: new Date(),
      } as any);

      const passedUpdates = (stampCardDAO.updateStampCardByID as any).mock.calls[0][1];
      expect(passedUpdates).not.toHaveProperty('stamps_needed');
      expect(passedUpdates).not.toHaveProperty('status');
      expect(passedUpdates).not.toHaveProperty('notification_time_sent');
    });
  });

  describe('deleteStampCardByID', () => {
    it('deletes an active card', async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );
      await service.deleteStampCardByID(validCardId, validUserId);
      expect(stampCardDAO.deleteStampCardByID).toHaveBeenCalledWith(validCardId);
    });

    it("throws NotFoundError when the card doesn't exist", async () => {
      (stampCardDAO.getStampCardByID as any).mockResolvedValue(null);
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(service.deleteStampCardByID(validCardId, validUserId)).rejects.toThrow(
        NotFoundError,
      );
    });

    it('throws ValidationError when the card is already deleted', async () => {
      (stampCardDAO.getStampCardByID as any).mockResolvedValue({ ...baseCard, deleted: true });
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(service.deleteStampCardByID(validCardId, validUserId)).rejects.toThrow(
        ValidationError,
      );
    });
  });

  describe('getStampCardByID', () => {
    it('throws NotFoundError when the card belongs to another user', async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );
      await expect(service.getStampCardByID(validCardId, otherUserId)).rejects.toThrow(
        NotFoundError,
      );
    });

    it('gives the same message for a missing card and a card owned by someone else', async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      const notYours = await service.getStampCardByID(validCardId, otherUserId).catch((e) => e);
      (stampCardDAO.getStampCardByID as any).mockResolvedValue(null);
      const missing = await service.getStampCardByID(validCardId, validUserId).catch((e) => e);

      expect(notYours.message).toBe(missing.message);
    });
  });

  describe('updateStampCardByID ownership', () => {
    it("does not update another user's card", async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(
        service.updateStampCardByID(validCardId, otherUserId, { nickname: 'x' }),
      ).rejects.toThrow(NotFoundError);
      expect(stampCardDAO.updateStampCardByID).not.toHaveBeenCalled();
    });
  });

  describe('deleteStampCardByID ownership', () => {
    it("does not delete another user's card", async () => {
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(service.deleteStampCardByID(validCardId, otherUserId)).rejects.toThrow(
        NotFoundError,
      );
      expect(stampCardDAO.deleteStampCardByID).not.toHaveBeenCalled();
    });

    it("returns NotFound, not 'already deleted', for another user's deleted card", async () => {
      (stampCardDAO.getStampCardByID as any).mockResolvedValue({ ...baseCard, deleted: true });
      const service = createStampCardService(
        stampCardDAO,
        userDAO,
        businessDAO,
        privateBusinessService,
        mockPool as Pool,
      );

      await expect(service.deleteStampCardByID(validCardId, otherUserId)).rejects.toThrow(
        NotFoundError,
      );
    });
  });
});

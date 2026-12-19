import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createNotificationService } from '../../services/notification.service';
import type { NotificationDAO, UserDAO } from '../../dao';
import { NotFoundError, InvalidUUIDError } from '../../utils/validators';

describe('notificationService', () => {
  let notificationDAO: NotificationDAO;
  let userDAO: UserDAO;

  const validUserId = 'a1b2c3d4-0000-0000-0000-000000000005';
  const validNotificationId = 'a1b2c3d4-0000-0000-0000-000000000011';
  const otherUserId = 'a1b2c3d4-0000-0000-0000-000000000099';

  const baseNotification = {
    id: validNotificationId,
    user_id: validUserId,
    stamp_card_id: null,
    gift_card_id: null,
    location_id: null,
    type: 'stamp_reminder',
    status: 'pending' as const,
    sent_at: null,
    subject: 'You have stamps!',
    body: 'Come back and earn more stamps.',
  };

  beforeEach(() => {
    notificationDAO = {
      createNotification: vi.fn(),
      getNotificationByID: vi.fn().mockResolvedValue(baseNotification),
      getAllNotificationsByUserID: vi.fn().mockResolvedValue([baseNotification]),
      markNotificationRead: vi.fn(),
    } as unknown as NotificationDAO;

    userDAO = {
      getUserByID: vi.fn().mockResolvedValue({ id: validUserId }),
    } as unknown as UserDAO;
  });

  function service() {
    return createNotificationService(notificationDAO, userDAO);
  }

  describe('getNotificationByID', () => {
    it('returns the notification when found', async () => {
      const result = await service().getNotificationByID(validNotificationId, validUserId);
      expect(result).toEqual(baseNotification);
    });

    it('throws InvalidUUIDError for a malformed id', async () => {
      await expect(service().getNotificationByID('not-a-uuid', validUserId)).rejects.toThrow(
        InvalidUUIDError,
      );
      expect(notificationDAO.getNotificationByID).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the notification doesn't exist", async () => {
      (notificationDAO.getNotificationByID as any).mockResolvedValue(null);
      await expect(service().getNotificationByID(validNotificationId, validUserId)).rejects.toThrow(
        NotFoundError,
      );
    });
  });

  describe('getAllNotificationsByUserID', () => {
    it('returns notifications when the user exists', async () => {
      const result = await service().getAllNotificationsByUserID(validUserId);
      expect(result).toEqual([baseNotification]);
    });

    it('returns an empty array for an existing user with no notifications', async () => {
      (notificationDAO.getAllNotificationsByUserID as any).mockResolvedValue([]);
      const result = await service().getAllNotificationsByUserID(validUserId);
      expect(result).toEqual([]);
    });

    it('throws InvalidUUIDError for a malformed user_id', async () => {
      await expect(service().getAllNotificationsByUserID('not-a-uuid')).rejects.toThrow(
        InvalidUUIDError,
      );
      expect(userDAO.getUserByID).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when the user doesn't exist, without querying notifications", async () => {
      (userDAO.getUserByID as any).mockResolvedValue(null);
      await expect(service().getAllNotificationsByUserID(validUserId)).rejects.toThrow(
        NotFoundError,
      );
      expect(notificationDAO.getAllNotificationsByUserID).not.toHaveBeenCalled();
    });
  });

  describe('markNotificationAsRead', () => {
    const ownerId = 'a1b2c3d4-0000-0000-0000-000000000005';
    const notificationId = 'a1b2c3d4-0000-0000-0000-000000000011';
    const pending = {
      id: notificationId,
      user_id: ownerId,
      status: 'pending' as const,
    };
    const read = { ...pending, status: 'read' as const };

    function setup(overrides: Partial<Record<keyof NotificationDAO, unknown>> = {}) {
      const dao = {
        getNotificationByID: vi.fn().mockResolvedValue(pending),
        markNotificationRead: vi.fn().mockResolvedValue(read),
        ...overrides,
      } as unknown as NotificationDAO;
      return { dao, service: createNotificationService(dao, {} as UserDAO) };
    }

    it('marks the notification read through the guarded DAO transition', async () => {
      const { dao, service } = setup();

      const result = await service.markNotificationAsRead(notificationId, ownerId);

      expect(result.status).toBe('read');
      expect(dao.markNotificationRead).toHaveBeenCalledWith(notificationId);
    });

    it('returns an already-read notification without touching the DAO again', async () => {
      const { dao, service } = setup({ getNotificationByID: vi.fn().mockResolvedValue(read) });

      const result = await service.markNotificationAsRead(notificationId, ownerId);

      expect(result).toEqual(read);
      expect(dao.markNotificationRead).not.toHaveBeenCalled();
    });

    it('returns the row when a concurrent read won the race', async () => {
      const { service } = setup({
        getNotificationByID: vi.fn().mockResolvedValueOnce(pending).mockResolvedValueOnce(read),
        markNotificationRead: vi.fn().mockResolvedValue(null),
      });

      await expect(service.markNotificationAsRead(notificationId, ownerId)).resolves.toEqual(read);
    });

    it('throws NotFoundError when the update matched nothing and the row is gone', async () => {
      const { service } = setup({
        getNotificationByID: vi.fn().mockResolvedValueOnce(pending).mockResolvedValueOnce(null),
        markNotificationRead: vi.fn().mockResolvedValue(null),
      });

      await expect(service.markNotificationAsRead(notificationId, ownerId)).rejects.toThrow(
        NotFoundError,
      );
    });

    it("throws NotFoundError for someone else's notification, without updating", async () => {
      const { dao, service } = setup();

      await expect(
        service.markNotificationAsRead(notificationId, 'a1b2c3d4-0000-0000-0000-000000000099'),
      ).rejects.toThrow(NotFoundError);
      expect(dao.markNotificationRead).not.toHaveBeenCalled();
    });

    it('throws InvalidUUIDError for a malformed id', async () => {
      const { dao, service } = setup();

      await expect(service.markNotificationAsRead('not-a-uuid', ownerId)).rejects.toThrow(
        InvalidUUIDError,
      );
      expect(dao.getNotificationByID).not.toHaveBeenCalled();
    });
  });

  describe('ownership', () => {
    it("getNotificationByID throws NotFoundError for another user's notification", async () => {
      await expect(service().getNotificationByID(validNotificationId, otherUserId)).rejects.toThrow(
        NotFoundError,
      );
    });

    it('gives the same message for a missing notification and one owned by someone else', async () => {
      const notYours = await service()
        .getNotificationByID(validNotificationId, otherUserId)
        .catch((e) => e);
      (notificationDAO.getNotificationByID as any).mockResolvedValue(null);
      const missing = await service()
        .getNotificationByID(validNotificationId, validUserId)
        .catch((e) => e);

      expect(notYours.message).toBe(missing.message);
    });

    it("markNotificationAsRead does not touch another user's notification", async () => {
      await expect(
        service().markNotificationAsRead(validNotificationId, otherUserId),
      ).rejects.toThrow(NotFoundError);
      expect(notificationDAO.markNotificationRead).not.toHaveBeenCalled();
    });
  });
});

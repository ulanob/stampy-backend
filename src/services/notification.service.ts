import { NotificationDAO, UserDAO } from '../dao';
import { Notification } from '../models/notification.model';
import { NotFoundError, validateUUID } from '../utils/validators';
import { assertExists } from './helpers.service';

export type NotificationService = {
  getNotificationByID(id: string, user_id: string): Promise<Notification>;
  getAllNotificationsByUserID(user_id: string): Promise<Notification[]>;
  markNotificationAsRead(id: string, user_id: string): Promise<Notification>;
};

export function createNotificationService(
  notificationDAO: NotificationDAO,
  userDAO: UserDAO,
): NotificationService {
  async function loadOwnedNotification(id: string, user_id: string) {
    validateUUID(id);
    validateUUID(user_id);

    const notification = await notificationDAO.getNotificationByID(id);

    // Same error for "missing" and "not yours", so IDs can't be probed for existence
    if (!notification || notification.user_id !== user_id) {
      throw new NotFoundError('Could not find notification');
    }
    return notification;
  }
  return {
    async getNotificationByID(id: string, user_id: string): Promise<Notification> {
      return loadOwnedNotification(id, user_id);
    },

    async getAllNotificationsByUserID(user_id: string): Promise<Notification[]> {
      validateUUID(user_id);

      await assertExists(() => userDAO.getUserByID(user_id), 'User not found');

      const fetchedNotifications = await notificationDAO.getAllNotificationsByUserID(user_id);

      return fetchedNotifications;
    },

    async markNotificationAsRead(id: string, user_id: string): Promise<Notification> {
      // TODO: only allow sent -> read once the pipeline sets 'sent'
      await loadOwnedNotification(id, user_id);

      const updated = await notificationDAO.updateNotificationByID(id, { status: 'read' });

      if (!updated) {
        throw new NotFoundError('Could not find notification');
      }

      return updated;
    },
  };
}

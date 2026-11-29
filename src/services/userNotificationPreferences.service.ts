import { UserNotificationPreferencesDAO } from '../dao';
import {
  UserNotificationPreferences,
  CreateUserNotificationPreferencesInput,
  UpdateUserNotificationPreferencesInput,
} from '../models/user-notification-preferences.model';
import { NotFoundError, validateUUID, ValidationError } from '../utils/validators';
import { Pool } from 'pg';
import { requireFields } from './helpers.service';
import { Executor } from '../dao/types';

export type UserNotificationPreferencesService = {
  createUserNotificationPreferences(
    fields: CreateUserNotificationPreferencesInput,
    executor?: Executor,
  ): Promise<UserNotificationPreferences>;
  getUserNotificationPreferencesByUserID(user_id: string): Promise<UserNotificationPreferences>;
  updateUserNotificationPreferencesByUserID(
    user_id: string,
    updates: UpdateUserNotificationPreferencesInput,
  ): Promise<UserNotificationPreferences>;
};

export function createUserNotificationPreferencesService(
  userNotificationPreferencesDAO: UserNotificationPreferencesDAO,
  pool: Pool,
): UserNotificationPreferencesService {
  return {
    async createUserNotificationPreferences(
      fields: CreateUserNotificationPreferencesInput,
      executor: Executor = pool,
    ): Promise<UserNotificationPreferences> {
      // check required fields
      requireFields(fields, ['user_id']);
      validateUUID(fields.user_id);

      return await userNotificationPreferencesDAO.createUserNotificationPreferences(
        fields,
        executor,
      );
    },

    async getUserNotificationPreferencesByUserID(
      user_id: string,
    ): Promise<UserNotificationPreferences> {
      validateUUID(user_id);

      const fetchedUserNotificationPreferences =
        await userNotificationPreferencesDAO.getUserNotificationPreferencesByUserID(user_id);

      if (!fetchedUserNotificationPreferences) {
        throw new NotFoundError('Could not find userNotificationPreferences');
      }

      return fetchedUserNotificationPreferences;
    },

    async updateUserNotificationPreferencesByUserID(
      user_id: string,
      updates: UpdateUserNotificationPreferencesInput,
    ): Promise<UserNotificationPreferences> {
      validateUUID(user_id);

      if (updates === null || typeof updates !== 'object')
        throw new ValidationError('Invalid body');

      // Allowlist: the DAO builds SQL column names from the object's keys, so only known, client-settable fields may reach it.
      const safeUpdates: UpdateUserNotificationPreferencesInput = {
        notifications_enabled: updates.notifications_enabled,
        quiet_hours_start: updates.quiet_hours_start,
        quiet_hours_end: updates.quiet_hours_end,
        general_notification_window_start: updates.general_notification_window_start,
        general_notification_window_end: updates.general_notification_window_end,
        notify_window_days: updates.notify_window_days,
        daily_notification_cap: updates.daily_notification_cap,
      };

      // Check safeUpdates, not updates: a body of only unknown keys must be rejected too.
      if (Object.values(safeUpdates).every((v) => v === undefined)) {
        throw new ValidationError('No fields to update');
      }

      const updatedUserNotificationPreferences =
        await userNotificationPreferencesDAO.updateUserNotificationPreferencesByUserID(
          user_id,
          safeUpdates,
        );

      if (!updatedUserNotificationPreferences) {
        throw new NotFoundError('Could not update userNotificationPreferences');
      }

      return updatedUserNotificationPreferences;
    },
  };
}

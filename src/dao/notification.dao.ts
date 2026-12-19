import { Pool } from 'pg';
import {
  Notification,
  CreateNotificationInput,
  UpdateNotificationInput,
  NotificationStatus,
  allowedSources,
} from '@/src/models/index.model';
import { Executor } from './types';

const notificationTableName = 'notifications';

export type NotificationDAO = {
  createNotification(fields: CreateNotificationInput, executor: Executor): Promise<Notification>;
  getNotificationByID(id: string): Promise<Notification | null>;
  getAllNotificationsByUserID(user_id: string): Promise<Notification[]>;
  updateNotificationByID(
    id: string,
    updates: UpdateNotificationInput,
  ): Promise<Notification | null>;
  // Status moves are guarded in SQL against NOTIFICATION_TRANSITIONS.
  // null = not found, or not in a state that may move there.
  markNotificationSent(id: string): Promise<Notification | null>; // also sets sent_at
  markNotificationFailed(id: string): Promise<Notification | null>;
  markNotificationRead(id: string): Promise<Notification | null>;
};

export function createNotificationDAO(pool: Pool): NotificationDAO {
  // The WHERE clause is the guard: check and write are one atomic statement,
  // so two racing callers can't both apply the same move.
  async function transition(
    id: string,
    to: NotificationStatus,
    setSentAt = false,
  ): Promise<Notification | null> {
    const sqlString = `
      UPDATE ${notificationTableName}
      SET status = $1,
          ${setSentAt ? 'sent_at = NOW(),' : ''}
          updated_at = NOW()
      WHERE id = $2 AND status = ANY($3::text[])
      RETURNING ${notificationColumns}`;

    const result = await pool.query(sqlString, [to, id, allowedSources(to)]);
    const row = result.rows[0];
    return row ? mapDbRowToNotification(row) : null;
  }
  return {
    async createNotification(
      fields: CreateNotificationInput,
      executor: Executor,
    ): Promise<Notification> {
      const sqlString = `
      INSERT INTO ${notificationTableName}
        (
        user_id,
        stamp_card_id,
        gift_card_id,
        location_id,
        type,
        subject,
        body
        )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      RETURNING
        ${notificationColumns}`;

      const inputs = [
        fields.user_id,
        fields.stamp_card_id,
        fields.gift_card_id,
        fields.location_id,
        fields.type,
        fields.subject,
        fields.body,
      ];

      const result = await executor.query(sqlString, inputs);

      return mapDbRowToNotification(result.rows[0]);
    },

    async getNotificationByID(id: string): Promise<Notification | null> {
      const sqlString = `
        SELECT ${notificationColumns}
        FROM ${notificationTableName}
        WHERE id = $1
      `;

      const result = await pool.query(sqlString, [id]);
      const row = result.rows[0];
      if (!row) return null;

      return mapDbRowToNotification(row);
    },

    async getAllNotificationsByUserID(user_id: string): Promise<Notification[]> {
      const sqlString = `
        SELECT ${notificationColumns}
        FROM ${notificationTableName}
        WHERE user_id = $1
        ORDER BY created_at DESC
      `;

      const result = await pool.query(sqlString, [user_id]);

      return result.rows.map((row) => mapDbRowToNotification(row));
    },

    // could be updated as UpdateNotificationInput should only update status
    async updateNotificationByID(id: string, updates: UpdateNotificationInput) {
      const setArgs: string[] = [];
      const values: (string | number | NotificationStatus | boolean | Date | null)[] = [];

      let i = 1;

      // Safe: keys are derived from typed UpdateNotificationInput, not raw user input
      for (const [key, value] of Object.entries(updates)) {
        if (value !== undefined) {
          setArgs.push(`${key} = $${i}`);
          values.push(value);
          i++;
        }
      }

      if (setArgs.length === 0) {
        throw new Error('No fields to update');
      }

      const sqlString = `
      UPDATE ${notificationTableName}
      SET ${setArgs.join(', ')},
      updated_at = NOW()
      WHERE id = $${i}
      RETURNING *;
    `;
      values.push(id);

      const result = await pool.query(sqlString, values);
      const row = result.rows[0];
      if (!row) return null;

      return mapDbRowToNotification(row);
    },

    markNotificationSent: (id: string) => transition(id, 'sent', true),
    markNotificationFailed: (id: string) => transition(id, 'failed'),
    markNotificationRead: (id: string) => transition(id, 'read'),
  };
}

const notificationColumns = `
  id,
  user_id,
  stamp_card_id,
  gift_card_id,
  location_id,
  type,
  status,
  sent_at,
  subject,
  body,
  created_at,
  updated_at
`;

function mapDbRowToNotification(row: Notification): Notification {
  return {
    id: row.id,
    user_id: row.user_id,
    stamp_card_id: row.stamp_card_id,
    gift_card_id: row.gift_card_id,
    location_id: row.location_id,
    type: row.type,
    status: row.status,
    sent_at: row.sent_at,
    subject: row.subject,
    body: row.body,
    created_at: new Date(row.created_at),
    updated_at: new Date(row.updated_at),
  };
}

import { Pool } from 'pg';
import { DeviceToken, CreateDeviceTokenInput } from '../models/device-token.model';

const deviceTokenTableName = 'device_tokens';

export type DeviceTokenDAO = {
  upsertDeviceToken(fields: CreateDeviceTokenInput): Promise<DeviceToken>;
  deleteDeviceTokenByID(id: string, user_id: string): Promise<boolean>;
  getDeviceTokensByUserID(user_id: string): Promise<DeviceToken[]>;
};

export function createDeviceTokenDAO(pool: Pool): DeviceTokenDAO {
  return {
    // A token belongs to exactly one user at a time: registering it again
    // (same phone, new login) reassigns it instead of leaving two owners.
    async upsertDeviceToken(fields: CreateDeviceTokenInput): Promise<DeviceToken> {
      const sqlString = `
        INSERT INTO ${deviceTokenTableName} (user_id, platform, token)
        VALUES ($1, $2, $3)
        ON CONFLICT (token) DO UPDATE
          SET user_id = EXCLUDED.user_id,
              platform = EXCLUDED.platform,
              updated_at = NOW()
        RETURNING ${deviceTokenColumns}`;

      const result = await pool.query(sqlString, [fields.user_id, fields.platform, fields.token]);

      return mapDbRowToDeviceToken(result.rows[0]);
    },

    // Ownership lives in the WHERE clause: one atomic query, no read-then-delete race.
    async deleteDeviceTokenByID(id: string, user_id: string): Promise<boolean> {
      const sqlString = `
        DELETE FROM ${deviceTokenTableName}
        WHERE id = $1 AND user_id = $2
        RETURNING id`;

      const result = await pool.query(sqlString, [id, user_id]);

      return result.rows.length > 0;
    },

    async getDeviceTokensByUserID(user_id: string): Promise<DeviceToken[]> {
      const sqlString = `
        SELECT ${deviceTokenColumns}
        FROM ${deviceTokenTableName}
        WHERE user_id = $1
        ORDER BY created_at DESC`;

      const result = await pool.query(sqlString, [user_id]);

      return result.rows.map((row) => mapDbRowToDeviceToken(row));
    },
  };
}

const deviceTokenColumns = `
  id,
  user_id,
  platform,
  token,
  created_at,
  updated_at
`;

function mapDbRowToDeviceToken(row: DeviceToken): DeviceToken {
  return {
    id: row.id,
    user_id: row.user_id,
    platform: row.platform,
    token: row.token,
    created_at: new Date(row.created_at),
    updated_at: new Date(row.updated_at),
  };
}

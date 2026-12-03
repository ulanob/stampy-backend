import pool from '../../lib/db';

export async function insertOtherUser() {
  const { rows } = await pool.query(`INSERT INTO users (email) VALUES ($1) RETURNING id`, [
    `other-${crypto.randomUUID()}@example.com`,
  ]);
  return rows[0].id as string;
}

export async function insertPrivateBusiness(ownerId: string, name = 'Private') {
  const { rows } = await pool.query(
    `INSERT INTO businesses (name, type, source, owner_user_id)
     VALUES ($1, 'cafe', 'user', $2) RETURNING id`,
    [name, ownerId],
  );
  return rows[0].id as string;
}

export async function insertPrivateLocation(businessId: string, ownerId: string) {
  const { rows } = await pool.query(
    `INSERT INTO locations (business_id, address, lat, lng, geofence_radius, source, owner_user_id)
     VALUES ($1, 'Private St', 49.28, -123.12, 50, 'user', $2) RETURNING id`,
    [businessId, ownerId],
  );
  return rows[0].id as string;
}

import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createBusinessDAO, createLocationDAO } from '../../dao';

beforeAll(async () => {
  await clearAll();
  await seed();
});
afterAll(async () => {
  await clearAll();
});

async function rolledBack<T extends { id: string }>(
  table: 'businesses' | 'locations',
  create: (client: import('pg').PoolClient) => Promise<T>,
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const row = await create(client);
    await client.query('ROLLBACK');
    const after = await pool.query(`SELECT 1 FROM ${table} WHERE id = $1`, [row.id]);
    return after.rows.length;
  } finally {
    client.release();
  }
}

describe('create DAOs join the caller transaction', () => {
  test('createBusiness is rolled back with the transaction', async () => {
    const dao = createBusinessDAO(pool);
    const remaining = await rolledBack('businesses', (client) =>
      dao.createBusiness(
        {
          name: 'Tx Biz',
          type: 'cafe',
          source: 'user',
          external_id: null,
          owner_user_id: TEST_IDS.user1,
          imported_at: null,
        },
        client,
      ),
    );
    expect(remaining).toBe(0);
  });

  test('createLocation is rolled back with the transaction', async () => {
    const dao = createLocationDAO(pool);
    const remaining = await rolledBack('locations', (client) =>
      dao.createLocation(
        {
          business_id: TEST_IDS.business1,
          address: 'Tx St',
          lat: 1,
          lng: 1,
          geofence_radius: 100,
          source: 'user',
          external_id: null,
          owner_user_id: TEST_IDS.user1,
          imported_at: null,
        },
        client,
      ),
    );
    expect(remaining).toBe(0);
  });
});

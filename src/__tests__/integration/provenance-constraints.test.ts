import pool from '../../lib/db';
import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';

beforeAll(async () => {
  await clearAll();
  await seed();
});

afterAll(async () => {
  await clearAll();
});

// Asserting the constraint NAME proves the right rule fired, not just "some error".
describe('provenance constraints (DB backstop)', () => {
  describe('businesses', () => {
    test('rejects a user row without an owner', async () => {
      await expect(
        pool.query(`INSERT INTO businesses (name, type, source) VALUES ('x', 'cafe', 'user')`),
      ).rejects.toThrow(/businesses_provenance_check/);
    });

    test('rejects an osm row with an owner', async () => {
      await expect(
        pool.query(
          `INSERT INTO businesses (name, type, source, owner_user_id)
           VALUES ('x', 'cafe', 'osm', $1)`,
          [TEST_IDS.user1],
        ),
      ).rejects.toThrow(/businesses_provenance_check/);
    });

    test('rejects an unknown source', async () => {
      await expect(
        pool.query(`INSERT INTO businesses (name, type, source) VALUES ('x', 'cafe', 'banana')`),
      ).rejects.toThrow(/businesses_source_check/);
    });

    test('rejects a duplicate (source, external_id)', async () => {
      const externalId = crypto.randomUUID();
      const insert = `INSERT INTO businesses (name, type, source, external_id)
                      VALUES ('x', 'cafe', 'osm', $1)`;
      await pool.query(insert, [externalId]);
      await expect(pool.query(insert, [externalId])).rejects.toThrow(
        /businesses_source_external_id_idx/,
      );
    });

    test('allows many user rows with a NULL external_id (partial index)', async () => {
      const insert = `INSERT INTO businesses (name, type, source, owner_user_id)
                      VALUES ('mine', 'cafe', 'user', $1)`;
      await pool.query(insert, [TEST_IDS.user1]);
      await expect(pool.query(insert, [TEST_IDS.user1])).resolves.toBeDefined();
    });
  });

  describe('locations', () => {
    const base = `INSERT INTO locations (business_id, address, lat, lng, geofence_radius, source`;

    test('rejects a user row without an owner', async () => {
      await expect(
        pool.query(`${base}) VALUES ($1, 'x', 1, 1, 50, 'user')`, [TEST_IDS.business1]),
      ).rejects.toThrow(/locations_provenance_check/);
    });

    test('rejects an osm row with an owner', async () => {
      await expect(
        pool.query(`${base}, owner_user_id) VALUES ($1, 'x', 1, 1, 50, 'osm', $2)`, [
          TEST_IDS.business1,
          TEST_IDS.user1,
        ]),
      ).rejects.toThrow(/locations_provenance_check/);
    });

    test('rejects a duplicate (source, external_id)', async () => {
      const externalId = crypto.randomUUID();
      const insert = `${base}, external_id) VALUES ($1, 'x', 1, 1, 50, 'osm', $2)`;
      await pool.query(insert, [TEST_IDS.business1, externalId]);
      await expect(pool.query(insert, [TEST_IDS.business1, externalId])).rejects.toThrow(
        /locations_source_external_id_idx/,
      );
    });
  });
});

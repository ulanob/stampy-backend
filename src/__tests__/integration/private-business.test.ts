import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool, { withTransaction } from '../../lib/db';
import { createBusinessDAO, createLocationDAO } from '../../dao';
import { createPrivateBusinessService } from '../../services/privateBusiness.service';
import { ConflictError } from '../../utils/validators';

const service = createPrivateBusinessService(createBusinessDAO(pool), createLocationDAO(pool));

const input = (name: string) => ({
  name,
  type: 'cafe' as const,
  address: '9 Test Ave',
  lat: 49.3,
  lng: -123.1,
});

async function createOtherUser() {
  const { rows } = await pool.query(`INSERT INTO users (email) VALUES ($1) RETURNING id`, [
    `other-${crypto.randomUUID()}@example.com`,
  ]);
  return rows[0].id as string;
}

beforeAll(async () => {
  await clearAll();
  await seed();
});
afterAll(async () => {
  await clearAll();
});

describe('createPrivateBusinessWithLocation', () => {
  test('persists a private business and location owned by the viewer', async () => {
    const { business, location } = await withTransaction(pool, (client) =>
      service.createPrivateBusinessWithLocation(TEST_IDS.user1, input('Fresh Cafe'), client),
    );

    expect(business).toMatchObject({
      name: 'Fresh Cafe',
      source: 'user',
      owner_user_id: TEST_IDS.user1,
    });
    expect(location).toMatchObject({
      business_id: business.id,
      source: 'user',
      owner_user_id: TEST_IDS.user1,
      geofence_radius: 150,
    });
  });

  test('a second create of the same name nearby is a 409 carrying the existing rows', async () => {
    const first = await withTransaction(pool, (client) =>
      service.createPrivateBusinessWithLocation(TEST_IDS.user1, input('Dup Cafe'), client),
    );

    const err = await withTransaction(pool, (client) =>
      service.createPrivateBusinessWithLocation(TEST_IDS.user1, input('  dup   CAFE '), client),
    ).catch((e) => e);

    expect(err).toBeInstanceOf(ConflictError);
    expect(err.details.existing_business.id).toBe(first.business.id);
    expect(err.details.existing_location_id).toBe(first.location.id);
  });

  test("another user's private business is not a duplicate", async () => {
    await withTransaction(pool, (client) =>
      service.createPrivateBusinessWithLocation(TEST_IDS.user1, input('Mine Cafe'), client),
    );
    const otherUser = await createOtherUser();

    const theirs = await withTransaction(pool, (client) =>
      service.createPrivateBusinessWithLocation(otherUser, input('Mine Cafe'), client),
    );
    expect(theirs.business.owner_user_id).toBe(otherUser);
  });

  test('a later failure in the same transaction rolls back both rows', async () => {
    await expect(
      withTransaction(pool, async (client) => {
        await service.createPrivateBusinessWithLocation(
          TEST_IDS.user1,
          input('Rollback Cafe'),
          client,
        );
        throw new Error('forced failure');
      }),
    ).rejects.toThrow('forced failure');

    const { rows } = await pool.query(`SELECT 1 FROM businesses WHERE name = $1`, [
      'Rollback Cafe',
    ]);
    expect(rows.length).toBe(0);
  });
});

import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createBusinessDAO, createLocationDAO, createStampCardDAO, createUserDAO } from '../../dao';
import type { StampCardDAO } from '../../dao';
import { createPrivateBusinessService } from '../../services/privateBusiness.service';
import { createStampCardService } from '../../services/stampCard.service';
import { ConflictError, ValidationError } from '../../utils/validators';

const businessDAO = createBusinessDAO(pool);
const locationDAO = createLocationDAO(pool);
const stampCardDAO = createStampCardDAO(pool);
const userDAO = createUserDAO(pool);
const privateBusinessService = createPrivateBusinessService(businessDAO, locationDAO);

function serviceWith(cardDAO: StampCardDAO = stampCardDAO) {
  return createStampCardService(cardDAO, userDAO, businessDAO, privateBusinessService, pool);
}

const newBusiness = (name: string) => ({
  name,
  type: 'cafe' as const,
  address: '2 Card St',
  lat: 49.35,
  lng: -123.05,
});

const base = { user_id: TEST_IDS.user1, nickname: null, notes: null, stamps_needed: 8 } as any;

async function countBusinesses(name: string) {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM businesses WHERE name = $1', [
    name,
  ]);
  return rows[0].n as number;
}

beforeAll(async () => {
  await clearAll();
  await seed();
});
afterAll(async () => {
  await clearAll();
});

describe('createStampCard with new_business', () => {
  test('creates a private business, its location and the card together', async () => {
    const card = await serviceWith().createStampCard({
      ...base,
      new_business: newBusiness('Card Cafe'),
    });

    const business = await businessDAO.getBusinessByID(card.business_id, TEST_IDS.user1);
    expect(business).toMatchObject({
      name: 'Card Cafe',
      source: 'user',
      owner_user_id: TEST_IDS.user1,
    });

    const locations = await locationDAO.getLocationsByBusinessID(card.business_id, TEST_IDS.user1);
    expect(locations).toHaveLength(1);
    expect(locations[0]).toMatchObject({ owner_user_id: TEST_IDS.user1, address: '2 Card St' });
  });

  test('the new business is invisible to other users', async () => {
    const card = await serviceWith().createStampCard({
      ...base,
      new_business: newBusiness('Hidden Card Cafe'),
    });
    const { rows } = await pool.query(`INSERT INTO users (email) VALUES ($1) RETURNING id`, [
      `other-${crypto.randomUUID()}@example.com`,
    ]);

    expect(await businessDAO.getBusinessByID(card.business_id, rows[0].id)).toBeNull();
  });

  test('a failed card insert leaves no business or location behind', async () => {
    const broken: StampCardDAO = {
      ...stampCardDAO,
      createStampCard: async () => {
        throw new Error('forced failure');
      },
    };

    await expect(
      serviceWith(broken).createStampCard({ ...base, new_business: newBusiness('Orphan Cafe') }),
    ).rejects.toThrow('forced failure');

    expect(await countBusinesses('Orphan Cafe')).toBe(0);
  });

  test('a duplicate is a 409 with the existing business and creates no card', async () => {
    const first = await serviceWith().createStampCard({
      ...base,
      new_business: newBusiness('Twin Cafe'),
    });
    const before = await stampCardDAO.getAllStampCardsByUserID(TEST_IDS.user1);

    const err = await serviceWith()
      .createStampCard({ ...base, new_business: newBusiness('twin  CAFE') })
      .catch((e) => e);

    expect(err).toBeInstanceOf(ConflictError);
    expect(err.details.existing_business.id).toBe(first.business_id);

    const after = await stampCardDAO.getAllStampCardsByUserID(TEST_IDS.user1);
    expect(after).toHaveLength(before.length);
  });

  test('providing both business_id and new_business is rejected', async () => {
    await expect(
      serviceWith().createStampCard({
        ...base,
        business_id: TEST_IDS.business1,
        new_business: newBusiness('Both Cafe'),
      }),
    ).rejects.toThrow(ValidationError);
    expect(await countBusinesses('Both Cafe')).toBe(0);
  });

  test('the existing business_id path still works', async () => {
    const card = await serviceWith().createStampCard({ ...base, business_id: TEST_IDS.business1 });
    expect(card.business_id).toBe(TEST_IDS.business1);
  });
});

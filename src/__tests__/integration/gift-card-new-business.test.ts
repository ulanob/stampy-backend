import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import {
  createBusinessDAO,
  createLocationDAO,
  createGiftCardDAO,
  createGiftCardEventDAO,
  createUserDAO,
} from '../../dao';
import { createPrivateBusinessService } from '../../services/privateBusiness.service';
import { createGiftCardEventService } from '../../services/giftCardEvent.service';
import type { GiftCardEventService } from '../../services/giftCardEvent.service';
import { createGiftCardService } from '../../services/giftCard.service';
import { ConflictError, ValidationError } from '../../utils/validators';

const businessDAO = createBusinessDAO(pool);
const locationDAO = createLocationDAO(pool);
const giftCardDAO = createGiftCardDAO(pool);
const userDAO = createUserDAO(pool);
const eventService = createGiftCardEventService(createGiftCardEventDAO(pool), giftCardDAO, pool);
const privateBusinessService = createPrivateBusinessService(businessDAO, locationDAO);

function serviceWith(events: GiftCardEventService = eventService) {
  return createGiftCardService(
    giftCardDAO,
    userDAO,
    businessDAO,
    privateBusinessService,
    events,
    pool,
  );
}

const newBusiness = (name: string) => ({
  name,
  type: 'cafe' as const,
  address: '3 Gift St',
  lat: 49.36,
  lng: -123.04,
});

const payload = (extra: object) =>
  ({
    user_id: TEST_IDS.user1,
    nickname: null,
    notes: null,
    currency: 'CAD',
    amount: 30,
    request_id: crypto.randomUUID(),
    ...extra,
  }) as any;

async function count(sql: string, params: unknown[]) {
  const { rows } = await pool.query(sql, params);
  return rows[0].n as number;
}
const countBusinesses = (name: string) =>
  count('SELECT COUNT(*)::int AS n FROM businesses WHERE name = $1', [name]);
const countCards = () =>
  count('SELECT COUNT(*)::int AS n FROM gift_cards WHERE user_id = $1', [TEST_IDS.user1]);

beforeAll(async () => {
  await clearAll();
  await seed();
});
afterAll(async () => {
  await clearAll();
});

describe('createGiftCard with new_business', () => {
  test('creates a private business, its location, the card and the seed balance together', async () => {
    const card = await serviceWith().createGiftCard(
      payload({ new_business: newBusiness('Gift Cafe') }),
    );

    expect(card.current_balance).toBe(30);

    const business = await businessDAO.getBusinessByID(card.business_id, TEST_IDS.user1);
    expect(business).toMatchObject({
      name: 'Gift Cafe',
      source: 'user',
      owner_user_id: TEST_IDS.user1,
    });

    const locations = await locationDAO.getLocationsByBusinessID(card.business_id, TEST_IDS.user1);
    expect(locations).toHaveLength(1);

    const derived = await giftCardDAO.getGiftCardByID(card.id);
    expect(derived?.current_balance).toBe(30);
  });

  test('the new business is invisible to other users', async () => {
    const card = await serviceWith().createGiftCard(
      payload({ new_business: newBusiness('Hidden Gift Cafe') }),
    );
    const { rows } = await pool.query(`INSERT INTO users (email) VALUES ($1) RETURNING id`, [
      `other-${crypto.randomUUID()}@example.com`,
    ]);

    expect(await businessDAO.getBusinessByID(card.business_id, rows[0].id)).toBeNull();
  });

  test('a failed seed event leaves no business, location or card behind', async () => {
    const broken: GiftCardEventService = {
      ...eventService,
      createGiftCardEvent: async () => {
        throw new Error('forced failure');
      },
    };
    const cardsBefore = await countCards();

    await expect(
      serviceWith(broken).createGiftCard(
        payload({ new_business: newBusiness('Orphan Gift Cafe') }),
      ),
    ).rejects.toThrow('forced failure');

    expect(await countBusinesses('Orphan Gift Cafe')).toBe(0);
    expect(await countCards()).toBe(cardsBefore);
  });

  test('a retry with the same request_id returns the original card and creates nothing new', async () => {
    const body = payload({ new_business: newBusiness('Retry Cafe') });

    const first = await serviceWith().createGiftCard(body);
    const cardsAfterFirst = await countCards();
    const second = await serviceWith().createGiftCard(body);

    expect(second.id).toBe(first.id);
    expect(await countBusinesses('Retry Cafe')).toBe(1);
    expect(await countCards()).toBe(cardsAfterFirst);
  });

  test('the same request_id with a different business name is a ConflictError', async () => {
    const request_id = crypto.randomUUID();
    await serviceWith().createGiftCard(
      payload({ request_id, new_business: newBusiness('Original Cafe') }),
    );

    await expect(
      serviceWith().createGiftCard(
        payload({ request_id, new_business: newBusiness('Different Cafe') }),
      ),
    ).rejects.toThrow(ConflictError);
    expect(await countBusinesses('Different Cafe')).toBe(0);
  });

  test('a duplicate with a fresh request_id is a 409 carrying the existing business and creates no card', async () => {
    const first = await serviceWith().createGiftCard(
      payload({ new_business: newBusiness('Twin Gift Cafe') }),
    );
    const cardsBefore = await countCards();

    const err = await serviceWith()
      .createGiftCard(payload({ new_business: newBusiness('twin  GIFT cafe') }))
      .catch((e) => e);

    expect(err).toBeInstanceOf(ConflictError);
    expect(err.details.existing_business.id).toBe(first.business_id);
    expect(await countCards()).toBe(cardsBefore);
  });

  test('providing both business_id and new_business is rejected', async () => {
    await expect(
      serviceWith().createGiftCard(
        payload({ business_id: TEST_IDS.business1, new_business: newBusiness('Both Gift Cafe') }),
      ),
    ).rejects.toThrow(ValidationError);
    expect(await countBusinesses('Both Gift Cafe')).toBe(0);
  });

  test('the existing business_id path still works', async () => {
    const card = await serviceWith().createGiftCard(payload({ business_id: TEST_IDS.business1 }));
    expect(card.business_id).toBe(TEST_IDS.business1);
    expect(card.current_balance).toBe(30);
  });
});

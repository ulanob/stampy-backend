import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import { createGiftCardDAO, createStampCardDAO } from '../../dao';

beforeAll(async () => {
  await clearAll();
  await seed();
});

afterAll(async () => {
  await clearAll();
});

describe('card lists include the business name', () => {
  test('gift cards', async () => {
    const cards = await createGiftCardDAO(pool).getAllGiftCardsByUserID(TEST_IDS.user1);
    const card = cards.find((c) => c.id === TEST_IDS.giftCard1);
    expect(card?.business_name).toBe('Test Business 1');
    expect(card?.current_balance).toBe(50);
  });

  test('stamp cards', async () => {
    const cards = await createStampCardDAO(pool).getAllStampCardsByUserID(TEST_IDS.user1);
    const card = cards.find((c) => c.id === TEST_IDS.stampCard1);
    expect(card?.business_name).toBe('Test Business 1');
    expect(card?.stamps_acquired).toBe(1);
  });
});

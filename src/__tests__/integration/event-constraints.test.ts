import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';

beforeAll(async () => {
  await clearAll();
  await seed();
});
afterAll(async () => {
  await clearAll();
});

function insertStampEvent(type: string, quantity: number) {
  return pool.query(
    `INSERT INTO stamp_card_events (stamp_card_id, user_id, location_id, request_id, type, quantity)
     VALUES ($1, $2, NULL, $3, $4, $5)`,
    [TEST_IDS.stampCard1, TEST_IDS.user1, crypto.randomUUID(), type, quantity],
  );
}

function insertGiftEvent(type: string, amount: number) {
  return pool.query(
    `INSERT INTO gift_card_events (gift_card_id, user_id, location_id, request_id, type, amount)
     VALUES ($1, $2, NULL, $3, $4, $5)`,
    [TEST_IDS.giftCard1, TEST_IDS.user1, crypto.randomUUID(), type, amount],
  );
}

describe('stamp_card_events quantity CHECK', () => {
  test.each([
    ['stamp_added', 1],
    ['stamp_removed', 3],
    ['reward_redeemed', 0],
    ['card_expired', 0],
    ['card_deleted', 0],
  ])('accepts %s with quantity %i', async (type, quantity) => {
    await expect(insertStampEvent(type as string, quantity as number)).resolves.toBeDefined();
  });

  test.each([
    ['stamp_added', 0],
    ['stamp_added', -1],
    ['stamp_removed', 0],
    ['reward_redeemed', 1],
    ['card_expired', 1],
    ['card_deleted', -1],
  ])('rejects %s with quantity %i', async (type, quantity) => {
    await expect(insertStampEvent(type as string, quantity as number)).rejects.toThrow(
      /stamp_card_events_quantity_check/,
    );
  });
});

describe('gift_card_events amount CHECK', () => {
  test.each([
    ['balance_added', 10],
    ['balance_redeemed', 0.01],
    ['card_expired', 0],
    ['card_deleted', 0],
  ])('accepts %s with amount %d', async (type, amount) => {
    await expect(insertGiftEvent(type as string, amount as number)).resolves.toBeDefined();
  });

  test.each([
    ['balance_added', 0],
    ['balance_redeemed', -5],
    ['card_expired', 1],
    ['card_deleted', 0.01],
  ])('rejects %s with amount %d', async (type, amount) => {
    await expect(insertGiftEvent(type as string, amount as number)).rejects.toThrow(
      /gift_card_events_amount_check/,
    );
  });
});

import { seed, clearAll, TEST_IDS } from '../../scripts/testSeed';
import pool from '../../lib/db';
import {
  createBusinessDAO,
  createGiftCardDAO,
  createGiftCardEventDAO,
  createLocationDAO,
  createStampCardDAO,
  createStampCardEventDAO,
  createUserDAO,
} from '../../dao';
import { createGiftCardEventService } from '../../services/giftCardEvent.service';
import { createStampCardEventService } from '../../services/stampCardEvent.service';
import { ValidationError } from '../../utils/validators';
import { createGiftCardService } from '../../../src/services/giftCard.service';
import { createPrivateBusinessService } from '../../services/privateBusiness.service';

beforeAll(async () => {
  await clearAll();
  await seed();
});

afterAll(async () => {
  await clearAll();
});

const giftCardDAO = createGiftCardDAO(pool);
const privateBusinessService = createPrivateBusinessService(
  createBusinessDAO(pool),
  createLocationDAO(pool),
);
const giftCardEventService = createGiftCardEventService(
  createGiftCardEventDAO(pool),
  giftCardDAO,
  pool,
);
const stampCardDAO = createStampCardDAO(pool);
const stampCardEventService = createStampCardEventService(
  createStampCardEventDAO(pool),
  stampCardDAO,
  pool,
);

function giftEvent(
  gift_card_id: string,
  type: 'balance_added' | 'balance_redeemed',
  amount: number,
  request_id: string = crypto.randomUUID(),
) {
  return giftCardEventService.createGiftCardEvent({
    user_id: TEST_IDS.user1,
    gift_card_id,
    location_id: null,
    request_id,
    type,
    amount,
  });
}

async function newGiftCard(balance: number) {
  const card = await giftCardDAO.createGiftCard(
    {
      user_id: TEST_IDS.user1,
      business_id: TEST_IDS.business1,
      nickname: null,
      notes: null,
      currency: 'CAD',
      status: 'active',
    } as any,
    pool,
  );
  await giftEvent(card.id, 'balance_added', balance);
  return card;
}
async function warmPool(n: number) {
  const clients = await Promise.all(Array.from({ length: n }, () => pool.connect()));
  clients.forEach((c) => c.release());
}

describe('gift card events under concurrency', () => {
  test('simultaneous redemptions cannot overdraw a card', async () => {
    await warmPool(5);
    const card = await newGiftCard(20);

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => giftEvent(card.id, 'balance_redeemed', 15)),
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(rejected).toHaveLength(4);
    expect(rejected.every((r) => r.reason instanceof ValidationError)).toBe(true);

    const after = await giftCardDAO.getGiftCardByID(card.id);
    expect(after?.current_balance).toBe(5);
  });

  test('simultaneous retries of one request_id produce one event', async () => {
    await warmPool(5);
    const card = await newGiftCard(20);
    const requestId = crypto.randomUUID();

    const [a, b] = await Promise.all([
      giftEvent(card.id, 'balance_added', 10, requestId),
      giftEvent(card.id, 'balance_added', 10, requestId),
    ]);

    expect(a.id).toBe(b.id);
    const after = await giftCardDAO.getGiftCardByID(card.id);
    expect(after?.current_balance).toBe(30);
  });

  test('one request_id used on two different cards at once: loser gets a ValidationError, not a 500', async () => {
    await warmPool(5);
    const cardA = await newGiftCard(10);
    const cardB = await newGiftCard(10);
    const requestId = crypto.randomUUID();

    const results = await Promise.allSettled([
      giftEvent(cardA.id, 'balance_added', 5, requestId),
      giftEvent(cardB.id, 'balance_added', 5, requestId),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ValidationError);
  });
});

describe('stamp card events under concurrency', () => {
  test('simultaneous stamp_added events overflow instead of overfilling the card', async () => {
    const card = await stampCardDAO.createStampCard(
      {
        user_id: TEST_IDS.user1,
        business_id: TEST_IDS.business1,
        nickname: 'concurrency-test', // overflow cards copy the nickname, so we can find them
        notes: null,
        stamps_needed: 10,
        status: 'active',
      } as any,
      pool,
    );

    await warmPool(5);

    // two 7-stamp adds on a 10-stamp card: 7, then 3 + an overflow card holding 4
    await Promise.all(
      [1, 2].map(() =>
        stampCardEventService.createStampCardEvent({
          user_id: TEST_IDS.user1,
          stamp_card_id: card.id,
          location_id: null,
          request_id: crypto.randomUUID(),
          type: 'stamp_added',
          quantity: 7,
        }),
      ),
    );

    const original = await stampCardDAO.getStampCardByID(card.id);
    expect(original?.stamps_acquired).toBe(10);
    expect(original?.status).toBe('completed');

    const all = await stampCardDAO.getAllStampCardsByUserID(TEST_IDS.user1);
    const overflow = all.filter((c) => c.nickname === 'concurrency-test' && c.id !== card.id);
    expect(overflow).toHaveLength(1);
    expect(overflow[0].stamps_acquired).toBe(4);
  });
});

describe('gift card creation under concurrency', () => {
  test('simultaneous creates with one request_id produce one card and one event', async () => {
    const giftCardService = createGiftCardService(
      giftCardDAO,
      createUserDAO(pool),
      createBusinessDAO(pool),
      privateBusinessService,
      giftCardEventService,
      pool,
    );
    await warmPool(5);

    const request_id = crypto.randomUUID();
    const body = {
      user_id: TEST_IDS.user1,
      business_id: TEST_IDS.business1,
      currency: 'CAD',
      nickname: null,
      notes: null,
      amount: 25,
      request_id,
    } as any;

    const [a, b] = await Promise.all([
      giftCardService.createGiftCard(body),
      giftCardService.createGiftCard(body),
    ]);

    expect(a.id).toBe(b.id);

    const events = await pool.query('SELECT COUNT(*) FROM gift_card_events WHERE request_id = $1', [
      request_id,
    ]);
    expect(Number(events.rows[0].count)).toBe(1);
  });
});

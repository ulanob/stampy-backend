import { giftCardEventService, requireAuth } from '@/src/composition';
import { CreateGiftCardEventInput } from '@/src/models/gift-card-event.model';
import { handleRouteError, validateUUID } from '@/src/utils/validators';
import { NextResponse } from 'next/server';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  try {
    const user = await requireAuth(request); // 401 first
    const { id } = await params;
    const cardId = id.trim();
    validateUUID(cardId);

    const requestId = new URL(request.url).searchParams.get('request_id');

    if (requestId) {
      const event = await giftCardEventService.getGiftCardEventByRequestID(
        requestId,
        cardId,
        user.id,
      );
      if (!event) {
        return NextResponse.json({ error: 'Gift card event not found' }, { status: 404 });
      }
      return NextResponse.json(event, { status: 200 });
    }

    const events = await giftCardEventService.getGiftCardEventsByGiftCardID(cardId, user.id);
    return NextResponse.json(events, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/gift-cards/[id]/gift-card-events');
  }
}

export async function POST(request: Request, { params }: Ctx) {
  try {
    const user = await requireAuth(request);
    const { id } = await params;
    validateUUID(id.trim());

    const body: Omit<CreateGiftCardEventInput, 'user_id' | 'gift_card_id'> = await request.json();

    // user_id and gift_card_id come last so body values can't override them
    const created = await giftCardEventService.createGiftCardEvent({
      ...body,
      gift_card_id: id.trim(),
      user_id: user.id,
    });

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return handleRouteError(error, 'POST /api/v1/gift-cards/[id]/gift-card-events');
  }
}

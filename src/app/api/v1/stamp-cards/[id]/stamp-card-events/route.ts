import { requireAuth, stampCardEventService } from '@/src/composition';
import {
  CreateStampCardEventInput,
  STAMP_QUANTITY_EVENT_TYPES,
} from '@/src/models/stamp-card-event.model';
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
      const event = await stampCardEventService.getStampCardEventByRequestID(
        requestId,
        cardId,
        user.id,
      );
      if (!event) {
        return NextResponse.json({ error: 'Stamp card event not found' }, { status: 404 });
      }
      return NextResponse.json(event, { status: 200 });
    }

    const events = await stampCardEventService.getStampCardEventsByStampCardID(cardId, user.id);
    return NextResponse.json(events, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/stamp-cards/[id]/stamp-card-events');
  }
}

export async function POST(request: Request, { params }: Ctx) {
  try {
    const user = await requireAuth(request);
    const { id } = await params;
    validateUUID(id.trim());

    const body: Omit<CreateStampCardEventInput, 'user_id' | 'stamp_card_id'> = await request.json();

    const defaultQuantity = STAMP_QUANTITY_EVENT_TYPES.includes(body.type) ? 1 : 0;

    // user_id and stamp_card_id come last so body values can't override them
    const created = await stampCardEventService.createStampCardEvent({
      ...body,
      stamp_card_id: id.trim(),
      user_id: user.id,
      quantity: body.quantity ?? defaultQuantity,
    });

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return handleRouteError(error, 'POST /api/v1/stamp-cards/[id]/stamp-card-events');
  }
}

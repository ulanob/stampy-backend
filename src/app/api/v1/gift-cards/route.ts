import { giftCardService, requireAuth } from '@/src/composition';
import { CreateGiftCardRequestBody } from '@/src/models/gift-card.model';
import { NextResponse } from 'next/server';
import { handleRouteError } from '@/src/utils/validators';

export async function POST(request: Request) {
  try {
    const user = await requireAuth(request);
    const body: Omit<CreateGiftCardRequestBody, 'user_id'> = await request.json();

    const createdCard = await giftCardService.createGiftCard({ ...body, user_id: user.id });

    return NextResponse.json(createdCard, { status: 201 });
  } catch (error) {
    return handleRouteError(error, 'POST /api/v1/gift-cards');
  }
}

import { giftCardService, requireSelf } from '@/src/composition';
import { handleRouteError } from '@/src/utils/validators';
import { NextResponse } from 'next/server';

export async function GET(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  try {
    const { userId } = await params;
    const user = await requireSelf(request, userId);

    const giftCards = await giftCardService.getAllGiftCardsByUserId(user.id);

    return NextResponse.json(giftCards, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/users/[userId]/gift-cards');
  }
}

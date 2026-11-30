import { requireSelf, stampCardService } from '@/src/composition';
import { validateUUID, handleRouteError } from '@/src/utils/validators';
import { NextResponse } from 'next/server';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ userId: string; cardId: string }> },
) {
  try {
    const { userId, cardId } = await params;
    const user = await requireSelf(request, userId); // 401 -> 400 -> 403
    validateUUID(cardId.trim());

    const stampCard = await stampCardService.getStampCardByID(cardId.trim(), user.id);

    return NextResponse.json(stampCard, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/users/[userId]/stamp-cards/[cardId]');
  }
}

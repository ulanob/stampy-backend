import { requireSelf, stampCardService } from '@/src/composition';
import { handleRouteError } from '@/src/utils/validators';
import { NextResponse } from 'next/server';

export async function GET(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  try {
    const { userId } = await params;
    const user = await requireSelf(request, userId);

    const stampCards = await stampCardService.getAllStampCardsByUserId(user.id);

    return NextResponse.json(stampCards, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/users/[userId]/stamp-cards');
  }
}

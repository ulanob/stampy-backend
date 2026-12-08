import { requireAuth, stampCardService } from '@/src/composition';
import { CreateStampCardRequestBody } from '@/src/models/stamp-card.model';
import { NextResponse } from 'next/server';
import { handleRouteError } from '@/src/utils/validators';

export async function POST(request: Request) {
  try {
    const user = await requireAuth(request);
    const body: Omit<CreateStampCardRequestBody, 'user_id'> = await request.json();

    const createdCard = await stampCardService.createStampCard({ ...body, user_id: user.id });

    return NextResponse.json(createdCard, { status: 201 });
  } catch (error) {
    return handleRouteError(error, 'POST /api/v1/stamp-cards/');
  }
}

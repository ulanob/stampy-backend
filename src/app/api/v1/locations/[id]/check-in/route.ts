import { checkInService, requireAuth } from '@/src/composition';
import { handleRouteError, validateUUID } from '@/src/utils/validators';
import { NextResponse } from 'next/server';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(request); // first, so no token is a 401, not a 400
    const { id } = await params;
    const location_id = id.trim();
    validateUUID(location_id);

    await checkInService.checkIn(location_id, user.id);

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return handleRouteError(error, 'POST /api/v1/locations/[id]/check-in');
  }
}

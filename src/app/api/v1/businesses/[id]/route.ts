import { businessService, requireAuth } from '@/src/composition';
import { NextResponse } from 'next/server';
import { validateUUID, handleRouteError } from '@/src/utils/validators';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(request);
    const { id } = await params;
    validateUUID(id.trim());

    const business = await businessService.getBusinessByID(id, user.id);

    return NextResponse.json(business, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/businesses/[id]');
  }
}

import { NextResponse } from 'next/server';
import { validateUUID, handleRouteError } from '@/src/utils/validators';
import { locationService, requireAuth } from '@/src/composition';

export async function GET(request: Request) {
  try {
    const user = await requireAuth(request);
    const { searchParams } = new URL(request.url);
    const businessId = searchParams.get('business_id');

    if (businessId) validateUUID(businessId);

    const locations = businessId
      ? await locationService.getLocationsByBusinessID(businessId, user.id)
      : await locationService.getAllLocations(user.id);

    return NextResponse.json(locations, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/locations/');
  }
}

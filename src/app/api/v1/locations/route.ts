import { NextResponse } from 'next/server';
import { validateUUID, handleRouteError } from '@/src/utils/validators';
import { locationService, requireAuth } from '@/src/composition';

export async function GET(request: Request) {
  try {
    await requireAuth(request);

    const businessId = new URL(request.url).searchParams.get('business_id');
    if (businessId) validateUUID(businessId);

    const locations = businessId
      ? await locationService.getLocationsByBusinessID(businessId)
      : await locationService.getAllLocations();

    return NextResponse.json(locations, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/locations/');
  }
}

import { locationService, requireAuth } from '@/src/composition';
import { handleRouteError } from '@/src/utils/validators';
import { NextResponse } from 'next/server';

// Absent or empty -> undefined (service reports "missing"); anything else -> Number
// (so garbage becomes NaN and the service rejects it).
function numberParam(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === '') return undefined;
  return Number(raw);
}

export async function GET(request: Request) {
  try {
    const user = await requireAuth(request);
    const { searchParams } = new URL(request.url);

    const locations = await locationService.getNearbyLocations(user.id, {
      lat: numberParam(searchParams.get('lat')),
      lng: numberParam(searchParams.get('lng')),
      limit: numberParam(searchParams.get('limit')),
    });

    return NextResponse.json(locations, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/locations/nearby');
  }
}

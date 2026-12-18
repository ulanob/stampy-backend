import { businessSearchService, requireAuth } from '@/src/composition';
import { ValidationError, handleRouteError } from '@/src/utils/validators';
import { NextResponse } from 'next/server';

// Absent or empty -> undefined (service reports "missing"); anything else -> Number
// (so garbage becomes NaN and the service rejects it). Same rule as /locations/nearby.
function numberParam(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === '') return undefined;
  return Number(raw);
}

// Absent -> undefined (treated as false); anything but true/false is a 400.
function booleanParam(name: string, raw: string | null): boolean | undefined {
  if (raw === null) return undefined;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new ValidationError(`${name} must be true or false`);
}

export async function GET(request: Request) {
  try {
    const user = await requireAuth(request);
    const { searchParams } = new URL(request.url);

    const results = await businessSearchService.searchBusinesses(user.id, {
      q: searchParams.get('q') ?? undefined,
      lat: numberParam(searchParams.get('lat')),
      lng: numberParam(searchParams.get('lng')),
      more: booleanParam('more', searchParams.get('more')),
    });

    return NextResponse.json(results, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/businesses/search');
  }
}

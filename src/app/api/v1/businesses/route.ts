import { businessService, requireAuth } from '@/src/composition';
import { handleRouteError } from '@/src/utils/validators';
import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  try {
    const user = await requireAuth(request);
    const businesses = await businessService.getAllBusinesses(user.id);

    return NextResponse.json(businesses, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/businesses/');
  }
}

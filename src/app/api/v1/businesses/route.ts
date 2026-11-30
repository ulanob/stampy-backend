import { businessService, requireAuth } from '@/src/composition';
import { handleRouteError } from '@/src/utils/validators';
import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  try {
    await requireAuth(request); // 401 first

    const businesses = await businessService.getAllBusinesses();

    return NextResponse.json(businesses, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/businesses/');
  }
}

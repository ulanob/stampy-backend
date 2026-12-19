import { deviceTokenService, requireSelf } from '@/src/composition';
import { RegisterDeviceTokenInput } from '@/src/models/device-token.model';
import { handleRouteError } from '@/src/utils/validators';
import { NextResponse } from 'next/server';

export async function POST(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  try {
    const { userId } = await params;
    const user = await requireSelf(request, userId);

    const body: RegisterDeviceTokenInput = await request.json();

    const deviceToken = await deviceTokenService.registerDeviceToken(user.id, body);

    return NextResponse.json(deviceToken, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'POST /api/v1/users/[userId]/device-tokens');
  }
}

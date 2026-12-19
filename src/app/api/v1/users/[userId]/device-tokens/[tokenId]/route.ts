import { deviceTokenService, requireSelf } from '@/src/composition';
import { handleRouteError } from '@/src/utils/validators';
import { NextResponse } from 'next/server';

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ userId: string; tokenId: string }> },
) {
  try {
    const { userId, tokenId } = await params;
    const user = await requireSelf(request, userId);

    await deviceTokenService.deleteDeviceToken(tokenId.trim(), user.id);

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return handleRouteError(error, 'DELETE /api/v1/users/[userId]/device-tokens/[tokenId]');
  }
}

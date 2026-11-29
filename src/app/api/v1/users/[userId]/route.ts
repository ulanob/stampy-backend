import { requireSelf, userService } from '@/src/composition';
import { toUserResponse, UpdateUserInput } from '@/src/models/user.model';
import { NextResponse } from 'next/server';
import { handleRouteError } from '@/src/utils/validators';

type Ctx = { params: Promise<{ userId: string }> };

export async function GET(request: Request, { params }: Ctx) {
  try {
    const { userId } = await params;
    const user = await requireSelf(request, userId);

    return NextResponse.json(toUserResponse(user), { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/users/[userId]');
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { userId } = await params;
    const user = await requireSelf(request, userId);

    const updates: UpdateUserInput = await request.json();
    const updated = await userService.updateUserByID(user.id, updates);

    return NextResponse.json(toUserResponse(updated), { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'PATCH /api/v1/users/[userId]');
  }
}

export async function DELETE(request: Request, { params }: Ctx) {
  try {
    const { userId } = await params;
    const user = await requireSelf(request, userId);

    await userService.deleteUserByID(user.id);

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return handleRouteError(error, 'DELETE /api/v1/users/[userId]');
  }
}

import { requireSelf, userNotificationPreferencesService } from '@/src/composition';
import { UpdateUserNotificationPreferencesInput } from '@/src/models/user-notification-preferences.model';
import { NextResponse } from 'next/server';
import { handleRouteError } from '@/src/utils/validators';

type Ctx = { params: Promise<{ userId: string }> };

export async function GET(request: Request, { params }: Ctx) {
  try {
    const { userId } = await params;
    const user = await requireSelf(request, userId);

    const prefs = await userNotificationPreferencesService.getUserNotificationPreferencesByUserID(
      user.id,
    );

    return NextResponse.json(prefs, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'GET /api/v1/users/[userId]/preferences');
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { userId } = await params;
    const user = await requireSelf(request, userId);

    const updates: UpdateUserNotificationPreferencesInput = await request.json();

    const updated =
      await userNotificationPreferencesService.updateUserNotificationPreferencesByUserID(
        user.id,
        updates,
      );

    return NextResponse.json(updated, { status: 200 });
  } catch (error) {
    return handleRouteError(error, 'PATCH /api/v1/users/[userId]/preferences');
  }
}

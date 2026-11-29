// lib/auth/require-self.ts
import type { User } from '../../models/user.model';
import { ForbiddenError, validateUUID } from '../../utils/validators';
import type { RequireAuth } from './require-auth';

export type RequireSelf = (request: Request, userId: string) => Promise<User>;

export function createRequireSelf(requireAuth: RequireAuth): RequireSelf {
  return async function requireSelf(request, userId) {
    const user = await requireAuth(request); // 401 first
    const id = userId.trim();
    validateUUID(id); // then 400
    if (user.id !== id) throw new ForbiddenError(); // then 403
    return user;
  };
}

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequireSelf } from '../../lib/auth/require-self';
import type { RequireAuth } from '../../lib/auth/require-auth';
import type { User } from '../../models/user.model';
import { ForbiddenError, InvalidUUIDError, UnauthorizedError } from '../../utils/validators';

describe('requireSelf', () => {
  const userId = 'a1b2c3d4-0000-0000-0000-000000000005';
  const otherId = 'a1b2c3d4-0000-0000-0000-000000000099';

  const user: User = {
    id: userId,
    display_name: null,
    email: null,
    auth_provider_id: 'sub-1',
    timezone: 'UTC',
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    deleted: false,
    deleted_at: null,
  };

  const request = new Request('http://localhost/api/v1/users/x');

  let requireAuth: ReturnType<typeof vi.fn> & RequireAuth;

  function requireSelf() {
    return createRequireSelf(requireAuth);
  }

  beforeEach(() => {
    requireAuth = vi.fn().mockResolvedValue(user) as typeof requireAuth;
  });

  it('returns the user when userId matches the token user', async () => {
    await expect(requireSelf()(request, userId)).resolves.toBe(user);
    expect(requireAuth).toHaveBeenCalledWith(request);
  });

  it('trims whitespace around userId before comparing', async () => {
    await expect(requireSelf()(request, `  ${userId} `)).resolves.toBe(user);
  });

  it('treats a case-mismatched UUID as a different user (403)', async () => {
    // Documents current behaviour: the compare is a plain string compare.
    // If you want case-insensitive matching, normalise both sides in requireSelf.
    await expect(requireSelf()(request, userId.toUpperCase())).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('throws ForbiddenError (403) for a valid UUID that is not the token user', async () => {
    const err = await requireSelf()(request, otherId).catch((e) => e);

    expect(err).toBeInstanceOf(ForbiddenError);
    expect((err as ForbiddenError).statusCode).toBe(403);
  });

  it('gives a nonexistent user and a real other user the same 403 (no existence leak)', async () => {
    const nonExistent = 'f1b2c3d4-0000-0000-0000-000000000024';

    const a = await requireSelf()(request, nonExistent).catch((e) => e);
    const b = await requireSelf()(request, otherId).catch((e) => e);

    expect(a).toBeInstanceOf(ForbiddenError);
    expect(b).toBeInstanceOf(ForbiddenError);
    expect(a.message).toBe(b.message);
  });

  it('throws InvalidUUIDError (400) for a malformed userId', async () => {
    await expect(requireSelf()(request, 'not-a-uuid')).rejects.toThrow(InvalidUUIDError);
  });

  describe('ordering: 401 -> 400 -> 403', () => {
    it('propagates the auth error and does not validate userId when requireAuth rejects', async () => {
      requireAuth.mockRejectedValue(new UnauthorizedError());

      const err = await requireSelf()(request, 'not-a-uuid').catch((e) => e);

      expect(err).toBeInstanceOf(UnauthorizedError);
      expect(err).not.toBeInstanceOf(InvalidUUIDError);
      expect(err.statusCode).toBe(401);
    });

    it('propagates the soft-deleted 403 from requireAuth', async () => {
      requireAuth.mockRejectedValue(new ForbiddenError('Account deleted'));

      const err = await requireSelf()(request, userId).catch((e) => e);

      expect(err).toBeInstanceOf(ForbiddenError);
      expect(err.message).toBe('Account deleted');
    });

    it('checks the format (400) before the ownership compare (403)', async () => {
      // malformed AND not equal to the user: must be 400, not 403
      const err = await requireSelf()(request, 'nope').catch((e) => e);

      expect(err).toBeInstanceOf(InvalidUUIDError);
      expect(err).not.toBeInstanceOf(ForbiddenError);
    });
  });
});

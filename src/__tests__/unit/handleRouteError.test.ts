import { describe, it, expect } from 'vitest';
import { ConflictError, NotFoundError, handleRouteError } from '../../utils/validators';

describe('handleRouteError', () => {
  it('merges ConflictError details into the body', async () => {
    const res = handleRouteError(
      new ConflictError('duplicate', { existing_business: { id: 'b1' } }),
      'ctx',
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'duplicate', existing_business: { id: 'b1' } });
  });

  it('keeps the plain body when there are no details', async () => {
    const res = handleRouteError(new ConflictError('taken'), 'ctx');
    expect(await res.json()).toEqual({ error: 'taken' });
  });

  it('does not let details overwrite the error message', async () => {
    const res = handleRouteError(new ConflictError('real', { error: 'spoofed' }), 'ctx');
    expect((await res.json()).error).toBe('real');
  });

  it('is unchanged for other AppErrors', async () => {
    const res = handleRouteError(new NotFoundError('nope'), 'ctx');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'nope' });
  });
});

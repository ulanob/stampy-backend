import { describe, it, expect } from 'vitest';
import { NotFoundError } from '@/src/utils/validators';

// Guards vitest.config.ts: a runtime (non-type) import through the alias must resolve.
describe('@/ path alias', () => {
  it('resolves runtime imports in tests, like Next does', () => {
    expect(new NotFoundError()).toBeInstanceOf(Error);
  });
});

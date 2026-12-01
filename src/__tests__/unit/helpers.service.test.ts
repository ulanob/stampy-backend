import { describe, it, expect } from 'vitest';
import {
  isUniqueViolation,
  validatePositiveInteger,
  validatePositiveNumber,
} from '../../services/helpers.service';
import { ValidationError } from '../../utils/validators';

describe('validatePositiveNumber', () => {
  it.each([1, 5.5, 0.01, 1_000_000])('accepts %s', (value) => {
    expect(() => validatePositiveNumber(value, 'amount')).not.toThrow();
  });

  it.each([0, -1, -0.01, NaN, Infinity, -Infinity, '5', 'abc', null, undefined, {}, true])(
    'rejects %s',
    (value) => {
      expect(() => validatePositiveNumber(value, 'amount')).toThrow(ValidationError);
    },
  );

  it('includes the field name in the error message', () => {
    expect(() => validatePositiveNumber(0, 'quantity')).toThrow(
      'quantity must be a positive number',
    );
  });
});

describe('validatePositiveInteger', () => {
  it.each([1, 5, 1_000_000])('accepts %s', (value) => {
    expect(() => validatePositiveInteger(value, 'quantity')).not.toThrow();
  });

  it.each([0, -1, 1.5, 0.01, NaN, Infinity, -Infinity, '5', null, undefined, {}, true])(
    'rejects %s',
    (value) => {
      expect(() => validatePositiveInteger(value, 'quantity')).toThrow(ValidationError);
    },
  );

  it('includes the field name in the error message', () => {
    expect(() => validatePositiveInteger(0, 'quantity')).toThrow(
      'quantity must be a positive integer',
    );
  });
});

describe('isUniqueViolation', () => {
  it('matches code 23505 on the named constraint', () => {
    expect(isUniqueViolation({ code: '23505', constraint: 'x_idx' }, 'x_idx')).toBe(true);
  });

  it.each([
    [{ code: '23505', constraint: 'other_idx' }],
    [{ code: '23503', constraint: 'x_idx' }],
    [new Error('boom')],
    [null],
    ['23505'],
  ])('rejects %j', (err) => {
    expect(isUniqueViolation(err, 'x_idx')).toBe(false);
  });
});

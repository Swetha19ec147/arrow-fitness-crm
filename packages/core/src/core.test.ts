import { describe, expect, it } from 'vitest';
import { normalizePhone } from './index';

describe('normalizePhone', () => {
  it.each([
    ['98765 43210', '919876543210'],
    ['+91-98765-43210', '919876543210'],
    ['09876543210', '919876543210'],
    ['0091 9876543210', '919876543210'],
    ['919876543210', '919876543210'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it('returns null for empty values', () => {
    expect(normalizePhone('')).toBeNull();
    expect(normalizePhone(null)).toBeNull();
    expect(normalizePhone('abc')).toBeNull();
  });
});

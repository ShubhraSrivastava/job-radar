// @ts-check

import { describe, expect, it } from 'vitest';

import { DATA_CONTRACT_VERSION, canReadContract } from './version.js';

describe('DATA_CONTRACT_VERSION', () => {
  it('is a positive integer', () => {
    expect(Number.isInteger(DATA_CONTRACT_VERSION)).toBe(true);
    expect(DATA_CONTRACT_VERSION).toBeGreaterThanOrEqual(1);
  });
});

describe('canReadContract', () => {
  it('accepts the current contract version', () => {
    expect(canReadContract(DATA_CONTRACT_VERSION)).toBe(true);
  });

  it('accepts older contract versions', () => {
    expect(canReadContract(1)).toBe(true);
  });

  it('rejects a version from the future', () => {
    expect(canReadContract(DATA_CONTRACT_VERSION + 1)).toBe(false);
  });

  it.each([
    ['zero', 0],
    ['negative', -1],
    ['fractional', 1.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
  ])('rejects %s', (_label, value) => {
    expect(canReadContract(value)).toBe(false);
  });

  it.each([
    ['a numeric string', '1'],
    ['null', null],
    ['undefined', undefined],
    ['an object', {}],
  ])('rejects %s', (_label, value) => {
    expect(canReadContract(value)).toBe(false);
  });
});

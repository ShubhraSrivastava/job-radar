// @ts-check

import { describe, expect, it } from 'vitest';

import { dateKeyRange, expiresAfterDays, toDateKey } from './date.js';

describe('toDateKey', () => {
  it('formats an ISO instant as a UTC date key', () => {
    expect(toDateKey('2026-12-21T08:30:00Z')).toBe('2026-12-21');
  });

  it('uses UTC, not the offset in the input', () => {
    // 00:30 on the 22nd in IST is still the 21st in UTC. Bucketing by local
    // time would file the same posting under two different days.
    expect(toDateKey('2026-12-22T00:30:00+05:30')).toBe('2026-12-21');
  });

  it('accepts epoch milliseconds and Date objects', () => {
    expect(toDateKey(Date.UTC(2026, 11, 21))).toBe('2026-12-21');
    expect(toDateKey(new Date('2026-12-21T23:59:59Z'))).toBe('2026-12-21');
  });

  it('throws on unparseable input', () => {
    expect(() => toDateKey('not a date')).toThrow(/cannot parse/);
  });
});

describe('expiresAfterDays', () => {
  it('returns whole epoch seconds', () => {
    const result = expiresAfterDays(90, '2026-12-21T00:00:00Z');
    expect(result).toBe(Math.floor(Date.UTC(2026, 11, 21) / 1000) + 90 * 86_400);
    expect(Number.isInteger(result)).toBe(true);
  });

  it('supports the two retention windows the design uses', () => {
    const base = '2026-01-01T00:00:00Z';
    expect(expiresAfterDays(400, base) - expiresAfterDays(90, base)).toBe(310 * 86_400);
  });

  it('throws on unparseable input', () => {
    expect(() => expiresAfterDays(90, 'nope')).toThrow(/cannot parse/);
  });
});

describe('dateKeyRange', () => {
  it('returns a dense, oldest-first window', () => {
    expect(dateKeyRange(3, '2026-12-21T12:00:00Z')).toEqual([
      '2026-12-19',
      '2026-12-20',
      '2026-12-21',
    ]);
  });

  it('returns just the end day for a window of one', () => {
    expect(dateKeyRange(1, '2026-12-21T12:00:00Z')).toEqual(['2026-12-21']);
  });

  it('crosses month and year boundaries', () => {
    expect(dateKeyRange(3, '2027-01-01T00:00:00Z')).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
    ]);
  });

  it('spans a leap day', () => {
    expect(dateKeyRange(3, '2028-03-01T00:00:00Z')).toEqual([
      '2028-02-28',
      '2028-02-29',
      '2028-03-01',
    ]);
  });

  it('rejects a non-positive or fractional window', () => {
    expect(() => dateKeyRange(0)).toThrow(/positive integer/);
    expect(() => dateKeyRange(-1)).toThrow(/positive integer/);
    expect(() => dateKeyRange(1.5)).toThrow(/positive integer/);
  });
});

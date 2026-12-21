// @ts-check

import { describe, expect, it } from 'vitest';

import { compactAmount, formatChange, formatSalary, shortDate, timeAgo } from './format.js';

const now = new Date('2026-12-20T10:00:00.000Z');

describe('timeAgo', () => {
  it('reads in days for a recent posting', () => {
    expect(timeAgo('2026-12-18T10:00:00.000Z', now)).toBe('2 days ago');
  });

  it('says yesterday rather than 1 day ago', () => {
    expect(timeAgo('2026-12-19T10:00:00.000Z', now)).toBe('yesterday');
  });

  it('uses hours within a day', () => {
    expect(timeAgo('2026-12-20T07:00:00.000Z', now)).toBe('3 hours ago');
  });

  it('uses weeks and months as the gap grows', () => {
    expect(timeAgo('2026-12-06T10:00:00.000Z', now)).toBe('2 weeks ago');
    expect(timeAgo('2026-10-20T10:00:00.000Z', now)).toBe('2 months ago');
  });

  it('does not throw on a malformed date', () => {
    expect(timeAgo('not-a-date', now)).toBe('unknown');
  });

  it('handles an instant in the future without a negative reading', () => {
    // Clock skew between the publisher and the reader is real, and "in 2 hours"
    // is better than "-2 hours ago".
    expect(timeAgo('2026-12-20T12:00:00.000Z', now)).toBe('in 2 hours');
  });
});

describe('shortDate', () => {
  it('reads as a day and a month', () => {
    expect(shortDate('2026-12-19')).toMatch(/19/);
    expect(shortDate('2026-12-19')).toMatch(/Dec/);
  });

  it('does not shift the day in a timezone behind UTC', () => {
    // A date key is a calendar day, not an instant. Formatted in local time it
    // would show the 18th for anyone west of Greenwich.
    expect(shortDate('2026-12-19')).not.toMatch(/18/);
  });

  it('returns the key unchanged when it is not a date', () => {
    expect(shortDate('rubbish')).toBe('rubbish');
  });
});

describe('compactAmount', () => {
  it('writes rupees in lakhs, as an Indian listing does', () => {
    expect(compactAmount(2_500_000, 'INR')).toBe('₹25L');
  });

  it('writes crores above a hundred lakh', () => {
    expect(compactAmount(12_000_000, 'INR')).toBe('₹1.2Cr');
  });

  it('writes thousands below a lakh', () => {
    expect(compactAmount(45_000, 'INR')).toBe('₹45K');
  });

  it('drops a trailing .0', () => {
    expect(compactAmount(2_000_000, 'INR')).toBe('₹20L');
  });

  it('keeps one decimal where it matters', () => {
    expect(compactAmount(2_550_000, 'INR')).toBe('₹25.5L');
  });

  it('falls back to the locale for other currencies', () => {
    expect(compactAmount(90_000, 'USD')).toMatch(/\$/);
  });
});

describe('formatSalary', () => {
  it('reads as a range with its period', () => {
    expect(formatSalary({ min: 1_800_000, max: 2_500_000, currency: 'INR', period: 'year' })).toBe(
      '₹18L–₹25L a year',
    );
  });

  it('shows one figure when both ends are the same', () => {
    expect(formatSalary({ min: 2_500_000, max: 2_500_000, currency: 'INR', period: 'year' })).toBe(
      '₹25L a year',
    );
  });

  it('shows one figure when only one end is known', () => {
    expect(formatSalary({ min: 2_500_000, max: null, currency: 'INR', period: 'year' })).toBe(
      '₹25L a year',
    );
  });

  it('names a weekly period, which the schema allows', () => {
    expect(formatSalary({ min: 50_000, max: null, currency: 'INR', period: 'week' })).toBe(
      '₹50K a week',
    );
  });

  it('is null when there is no salary', () => {
    expect(formatSalary(null)).toBeNull();
  });

  it('is null when both ends are absent', () => {
    expect(formatSalary({ min: null, max: null, currency: 'INR', period: 'year' })).toBeNull();
  });
});

describe('formatChange', () => {
  it('signs a rise', () => {
    expect(formatChange(0.24)).toBe('+24%');
  });

  it('signs a fall', () => {
    expect(formatChange(-0.1)).toBe('-10%');
  });

  it('leaves zero unsigned', () => {
    expect(formatChange(0)).toBe('0%');
  });

  it('is null when there is no comparison', () => {
    expect(formatChange(null)).toBeNull();
  });

  it('is null for infinity, which a division by a zero baseline produces', () => {
    expect(formatChange(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

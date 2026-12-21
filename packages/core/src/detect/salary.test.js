// @ts-check

import { describe, expect, it } from 'vitest';

import { SALARY_PERIODS, normalizeSalary, parseGroupedNumber, parseSalaryText } from './salary.js';

describe('parseGroupedNumber', () => {
  it.each([
    ['25,00,000', 2_500_000],
    ['2,500,000', 2_500_000],
    ['150000', 150_000],
    ['1.2', 1.2],
    ['18', 18],
  ])('parses %s', (raw, expected) => {
    expect(parseGroupedNumber(raw)).toBe(expected);
  });

  it.each([
    ['', null],
    ['abc', null],
    ['1.2.3', null],
    ['-5', null],
  ])('rejects %s', (raw, expected) => {
    expect(parseGroupedNumber(raw)).toBe(expected);
  });
});

describe('normalizeSalary', () => {
  it('passes a well-formed salary through', () => {
    expect(
      normalizeSalary({ min: 2_500_000, max: 3_500_000, currency: 'INR', period: 'year' }),
    ).toEqual({ min: 2_500_000, max: 3_500_000, currency: 'INR', period: 'year' });
  });

  it('swaps bounds that arrive the wrong way round', () => {
    expect(normalizeSalary({ min: 3_500_000, max: 2_500_000, currency: 'INR' })).toEqual({
      min: 2_500_000,
      max: 3_500_000,
      currency: 'INR',
      period: 'year',
    });
  });

  it('keeps a one-sided range', () => {
    expect(normalizeSalary({ max: 1_800_000, currency: 'INR' })).toEqual({
      min: null,
      max: 1_800_000,
      currency: 'INR',
      period: 'year',
    });
  });

  it('keeps identical bounds as a pair, because a fixed figure is real', () => {
    expect(normalizeSalary({ min: 3_000_000, max: 3_000_000, currency: 'INR' })).toEqual({
      min: 3_000_000,
      max: 3_000_000,
      currency: 'INR',
      period: 'year',
    });
  });

  it.each([
    ['both bounds missing', {}],
    ['both bounds zero', { min: 0, max: 0 }],
    ['negative pay', { min: -100, max: -50 }],
    ['nulls', { min: null, max: null }],
    ['non-numeric junk', { min: 'competitive', max: 'negotiable' }],
    ['absurdly large', { min: 1e15 }],
  ])('returns null for %s', (_label, input) => {
    expect(normalizeSalary(input)).toBeNull();
  });

  it('normalises currency symbols and words to ISO codes', () => {
    expect(normalizeSalary({ min: 1, currency: '₹' })?.currency).toBe('INR');
    expect(normalizeSalary({ min: 1, currency: 'rupees' })?.currency).toBe('INR');
    expect(normalizeSalary({ min: 1, currency: 'inr' })?.currency).toBe('INR');
    expect(normalizeSalary({ min: 1, currency: '$' })?.currency).toBe('USD');
    expect(normalizeSalary({ min: 1, currency: 'usd' })?.currency).toBe('USD');
  });

  it('normalises period wording', () => {
    expect(normalizeSalary({ min: 1, period: 'per annum' })?.period).toBe('year');
    expect(normalizeSalary({ min: 1, period: 'monthly' })?.period).toBe('month');
    expect(normalizeSalary({ min: 1, period: 'hourly' })?.period).toBe('hour');
    expect(normalizeSalary({ min: 1, period: 'year' })?.period).toBe('year');
  });

  it('honours caller-supplied defaults', () => {
    expect(
      normalizeSalary({ min: 120_000 }, { defaultCurrency: 'USD', defaultPeriod: 'year' }),
    ).toEqual({ min: 120_000, max: null, currency: 'USD', period: 'year' });
  });

  it('only ever returns a documented period', () => {
    const result = normalizeSalary({ min: 1, period: 'fortnightly' });
    expect(SALARY_PERIODS).toContain(result?.period);
  });
});

describe('parseSalaryText: Indian formats', () => {
  it.each([
    ['18-24 LPA', { min: 1_800_000, max: 2_400_000, currency: 'INR', period: 'year' }],
    ['8 to 12 LPA', { min: 800_000, max: 1_200_000, currency: 'INR', period: 'year' }],
    ['12 LPA', { min: 1_200_000, max: 1_200_000, currency: 'INR', period: 'year' }],
    ['₹20L - 30L', { min: 2_000_000, max: 3_000_000, currency: 'INR', period: 'year' }],
    [
      '₹25,00,000 - ₹35,00,000 per annum',
      { min: 2_500_000, max: 3_500_000, currency: 'INR', period: 'year' },
    ],
    ['Rs. 1,50,000 per month', { min: 150_000, max: 150_000, currency: 'INR', period: 'month' }],
    ['₹80,000/month', { min: 80_000, max: 80_000, currency: 'INR', period: 'month' }],
    ['1.2 Cr', { min: 12_000_000, max: 12_000_000, currency: 'INR', period: 'year' }],
    ['45 lakhs', { min: 4_500_000, max: 4_500_000, currency: 'INR', period: 'year' }],
    ['INR 25,00,000', { min: 2_500_000, max: 2_500_000, currency: 'INR', period: 'year' }],
    ['50k per month', { min: 50_000, max: 50_000, currency: 'INR', period: 'month' }],
  ])('parses %s', (text, expected) => {
    expect(parseSalaryText(text)).toEqual(expected);
  });

  it('reads an en dash as a range separator', () => {
    expect(parseSalaryText('₹20L \u2013 ₹30L')).toEqual({
      min: 2_000_000,
      max: 3_000_000,
      currency: 'INR',
      period: 'year',
    });
  });
});

describe('parseSalaryText: other currencies', () => {
  it('parses a dollar range', () => {
    expect(parseSalaryText('$120,000 - $150,000 per year')).toEqual({
      min: 120_000,
      max: 150_000,
      currency: 'USD',
      period: 'year',
    });
  });

  it('inherits the currency stated on only one side of a range', () => {
    expect(parseSalaryText('$120,000 - 150,000 annually')).toEqual({
      min: 120_000,
      max: 150_000,
      currency: 'USD',
      period: 'year',
    });
  });
});

describe('parseSalaryText: bound direction', () => {
  it.each([
    ['up to 45 lakhs', { min: null, max: 4_500_000 }],
    ['upto ₹30,00,000', { min: null, max: 3_000_000 }],
    ['maximum of 40 LPA', { min: null, max: 4_000_000 }],
  ])('reads %s as a ceiling', (text, bounds) => {
    expect(parseSalaryText(text)).toMatchObject(bounds);
  });

  it.each([
    ['starting at 20 LPA', { min: 2_000_000, max: null }],
    ['minimum of 15 LPA', { min: 1_500_000, max: null }],
    ['at least 18 LPA', { min: 1_800_000, max: null }],
  ])('reads %s as a floor', (text, bounds) => {
    expect(parseSalaryText(text)).toMatchObject(bounds);
  });
});

describe('parseSalaryText: the period comes from the nearest wording', () => {
  // Regression: the period used to be scanned across the whole text in a fixed
  // hour-to-year order, so any stray "hourly" or "weekly" anywhere in a
  // description relabelled the salary. "Hourly standups. Pay is ₹25,00,000 per
  // annum" parsed as ₹25 lakh per hour.
  it.each([
    [
      'a stray "weekly" earlier in the text',
      'Campaigns go live weekly. Salary: ₹45,000 per month.',
      'month',
    ],
    [
      'a stray "hourly" earlier in the text',
      'Hourly standups. Pay is ₹25,00,000 per annum.',
      'year',
    ],
    ['a stray "daily" earlier in the text', 'Daily deploys. CTC 30 LPA.', 'year'],
    ['a stray "yearly" further along', '₹45,000 per month, reviewed yearly.', 'month'],
  ])('ignores %s', (_label, text, expected) => {
    expect(parseSalaryText(text)?.period).toBe(expected);
  });

  it.each([
    ['monthly before the figure', 'Monthly salary of ₹45,000.', 'month'],
    ['per annum before the figure', 'Per annum compensation of ₹25,00,000.', 'year'],
  ])('reads %s', (_label, text, expected) => {
    expect(parseSalaryText(text)?.period).toBe(expected);
  });

  it('falls back to year when the only period word is out of range', () => {
    const text =
      'Daily standups, weekly demos, and a good deal of other text in between here. ₹25,00,000.';
    expect(parseSalaryText(text)?.period).toBe('year');
  });

  it('lets the LPA unit outrank nearby prose, since it states the period itself', () => {
    expect(parseSalaryText('Monthly reviews. Package is 24 LPA.')).toEqual({
      min: 2_400_000,
      max: 2_400_000,
      currency: 'INR',
      period: 'year',
    });
  });

  it('reads an hourly contract rate', () => {
    expect(parseSalaryText('Contract at ₹2,500 per hour.')).toEqual({
      min: 2_500,
      max: 2_500,
      currency: 'INR',
      period: 'hour',
    });
  });

  it('does not read "pm" out of the middle of a word', () => {
    expect(parseSalaryText('Stipend of ₹45,000 for the apm cohort.')?.period).toBe('year');
  });
});

describe('parseSalaryText: rejects non-salary numbers', () => {
  it.each([
    ['no figure at all', 'Competitive salary and meaningful equity.'],
    ['years of experience', '5+ years of experience required.'],
    ['team size', 'You will join a team of 30 engineers.'],
    ['a headcount range', 'We are 50-200 people.'],
    ['a version number', 'We run Node.js 22 and React 19.'],
    ['empty', ''],
    ['whitespace', '   '],
  ])('returns null for %s', (_label, text) => {
    expect(parseSalaryText(text)).toBeNull();
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a number', 42],
  ])('returns null for %s', (_label, value) => {
    expect(parseSalaryText(/** @type {never} */ (value))).toBeNull();
  });

  it('finds the salary inside a full description that also names other periods', () => {
    const description =
      'Senior Fullstack Engineer, Bengaluru. 5+ years of experience with React and Node.js. ' +
      'We run daily standups and weekly demos. Hourly on-call rota shared across the team. ' +
      'Compensation: ₹28,00,000 - ₹42,00,000 per annum plus equity. Team of 40.';
    expect(parseSalaryText(description)).toEqual({
      min: 2_800_000,
      max: 4_200_000,
      currency: 'INR',
      period: 'year',
    });
  });
});

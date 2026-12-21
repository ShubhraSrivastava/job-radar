// @ts-check

import { normalizeForMatching } from '../text.js';

/** Pay periods a salary can be quoted over. */
export const SALARY_PERIODS = /** @type {const} */ (['hour', 'day', 'week', 'month', 'year']);

/** @typedef {(typeof SALARY_PERIODS)[number]} SalaryPeriod */

/**
 * @typedef {object} Salary
 * @property {number | null} min - lower bound in the quoted currency, or null
 * @property {number | null} max - upper bound in the quoted currency, or null
 * @property {string} currency - ISO 4217 code, uppercase
 * @property {SalaryPeriod} period - the period the figures are quoted over
 */

/** Anything above this is a data error rather than a salary. */
const MAX_PLAUSIBLE = 1e11;

/** Currency symbols and words, mapped to ISO 4217. */
const CURRENCY_TOKENS = [
  { pattern: /(?:₹|rs\.?(?![a-z])|inr|rupees?)/, code: 'INR' },
  { pattern: /(?:\$|usd|dollars?)/, code: 'USD' },
  { pattern: /(?:€|eur|euros?)/, code: 'EUR' },
  { pattern: /(?:£|gbp|pounds?)/, code: 'GBP' },
  { pattern: /(?:aed|dirhams?)/, code: 'AED' },
  { pattern: /(?:sgd)/, code: 'SGD' },
];

/** Period words, mapped to the canonical period. @type {ReadonlyArray<{ pattern: RegExp, period: SalaryPeriod }>} */
const PERIOD_TOKENS = [
  { pattern: /(?:per\s+hour|hourly|\/\s*hour|\/\s*hr|p\/h)(?![a-z])/, period: 'hour' },
  { pattern: /(?:per\s+day|daily|\/\s*day)(?![a-z])/, period: 'day' },
  { pattern: /(?:per\s+week|weekly|\/\s*week)(?![a-z])/, period: 'week' },
  {
    pattern: /(?:per\s+month|monthly|\/\s*month|\/\s*mo(?![a-z])|p\.?m\.?(?![a-z]))/,
    period: 'month',
  },
  {
    pattern:
      /(?:per\s+(?:annum|year)|annually|yearly|\/\s*year|\/\s*yr|p\.?a\.?(?![a-z])|lpa(?![a-z])|per\s+anum)/,
    period: 'year',
  },
];

/**
 * Multipliers that follow a figure. Indian postings quote lakhs and crores far
 * more often than full numbers, and "LPA" (lakhs per annum) carries both a
 * multiplier and a period.
 */
const MULTIPLIERS = [
  { pattern: /^(?:crores?|cr)(?![a-z])/, factor: 10_000_000 },
  { pattern: /^(?:lakhs?|lacs?|lpa|l)(?![a-z])/, factor: 100_000 },
  { pattern: /^(?:k)(?![a-z])/, factor: 1_000 },
  { pattern: /^(?:m|mn|million)(?![a-z])/, factor: 1_000_000 },
];

/**
 * Parse a numeric literal that may use Indian or Western digit grouping.
 *
 * "25,00,000" and "2,500,000" both mean 2500000; "1.2" means 1.2 so that
 * "1.2 Cr" works. A dot is only treated as a thousands separator when it is
 * followed by exactly three digits and the value has more than one group.
 *
 * @param {string} raw - the matched numeric text
 * @returns {number | null} the value, or null when it does not parse
 */
export function parseGroupedNumber(raw) {
  const cleaned = raw.replace(/,/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) {
    return null;
  }
  const value = Number.parseFloat(cleaned);
  return Number.isFinite(value) ? value : null;
}

/**
 * Coerce a value that should be a positive amount.
 *
 * @param {unknown} value - candidate amount
 * @returns {number | null} a finite positive number, or null
 */
function toAmount(value) {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? parseGroupedNumber(value)
        : null;

  if (numeric === null || !Number.isFinite(numeric) || numeric <= 0 || numeric > MAX_PLAUSIBLE) {
    return null;
  }
  return Math.round(numeric * 100) / 100;
}

/**
 * Normalise a salary that a source already gave us as structured fields.
 *
 * Adzuna supplies `salary_min` / `salary_max` as numbers plus a currency; this
 * tidies that into the shape the schema expects. Bounds arriving the wrong way
 * round are swapped rather than dropped, and a pair of identical bounds is kept
 * as a pair, because "₹30L–₹30L" genuinely means a fixed figure.
 *
 * @param {object} input - raw salary fields
 * @param {unknown} [input.min] - lower bound
 * @param {unknown} [input.max] - upper bound
 * @param {unknown} [input.currency] - currency code or symbol
 * @param {unknown} [input.period] - pay period
 * @param {object} [options] - options
 * @param {string} [options.defaultCurrency] - currency to assume when absent
 * @param {SalaryPeriod} [options.defaultPeriod] - period to assume when absent
 * @returns {Salary | null} the normalised salary, or null when there is no usable figure
 */
export function normalizeSalary(input, options = {}) {
  const { defaultCurrency = 'INR', defaultPeriod = 'year' } = options;

  let min = toAmount(input.min);
  let max = toAmount(input.max);

  if (min === null && max === null) {
    return null;
  }
  if (min !== null && max !== null && min > max) {
    [min, max] = [max, min];
  }

  let currency = defaultCurrency;
  if (typeof input.currency === 'string' && input.currency.trim() !== '') {
    const raw = normalizeForMatching(input.currency);
    const matched = CURRENCY_TOKENS.find(({ pattern }) => pattern.test(raw));
    currency = matched ? matched.code : raw.toUpperCase().slice(0, 3);
  }

  /** @type {SalaryPeriod} */
  let period = defaultPeriod;
  if (typeof input.period === 'string' && input.period.trim() !== '') {
    const raw = normalizeForMatching(input.period);
    const direct = SALARY_PERIODS.find((candidate) => candidate === raw);
    const matched = PERIOD_TOKENS.find(({ pattern }) => pattern.test(raw));
    period = direct ?? matched?.period ?? defaultPeriod;
  }

  return { min, max, currency, period };
}

/**
 * Pull a salary out of free text.
 *
 * Greenhouse and Lever rarely expose structured pay, so when a figure appears
 * at all it is inside the description: "₹25,00,000 - ₹35,00,000 per annum",
 * "18-24 LPA", "$120,000". A figure is only believed when a currency marker or
 * a magnitude word ("LPA", "lakh", "crore", "k") sits next to it — otherwise
 * "5+ years" and "team of 30" would read as pay.
 *
 * When no period is stated the result is quoted per year, which is how job
 * postings quote pay unless they say otherwise; `period` records that
 * assumption rather than hiding it.
 *
 * @param {string | null | undefined} text - text that may contain a salary
 * @returns {Salary | null} the parsed salary, or null when none was found
 */
export function parseSalaryText(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    return null;
  }

  const haystack = normalizeForMatching(text);

  const number = String.raw`\d{1,3}(?:[,\d]{0,12})?(?:\.\d{1,2})?`;
  const unit = String.raw`(?:crores?|cr|lakhs?|lacs?|lpa|l|k|m|mn|million)?`;
  const currencyMark = String.raw`(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp|aed|sgd)`;

  const rangePattern = new RegExp(
    String.raw`(${currencyMark})?\s*(${number})\s*(${unit})\s*(?:-|to|–|—|~)\s*(${currencyMark})?\s*(${number})\s*(${unit})`,
    'g',
  );
  const singlePattern = new RegExp(String.raw`(${currencyMark})?\s*(${number})\s*(${unit})`, 'g');

  /**
   * @param {string | undefined} unitText
   * @returns {number | null} the multiplier, or null when the unit is unknown
   */
  const factorFor = (unitText) => {
    const trimmed = (unitText ?? '').trim();
    if (trimmed === '') {
      return 1;
    }
    const matched = MULTIPLIERS.find(({ pattern }) => pattern.test(trimmed));
    return matched ? matched.factor : null;
  };

  /**
   * @param {string} source - the full matched text, used to look for markers
   * @param {string | undefined} currencyText
   * @param {string | undefined} unitText
   * @returns {boolean} whether the figure is backed by a currency or magnitude marker
   */
  const isCredible = (source, currencyText, unitText) =>
    Boolean((currencyText ?? '').trim()) ||
    /(?:crores?|cr|lakhs?|lacs?|lpa|k|m|mn|million)(?![a-z])/.test((unitText ?? '').trim()) ||
    /(?:₹|rs\.?|inr|\$|usd)/.test(source);

  /** @param {string} currencyText */
  const currencyFor = (currencyText) => {
    const matched = CURRENCY_TOKENS.find(({ pattern }) => pattern.test(currencyText));
    return matched?.code ?? null;
  };

  /** @type {SalaryPeriod | null} */
  let statedPeriod = null;
  for (const { pattern, period } of PERIOD_TOKENS) {
    if (pattern.test(haystack)) {
      statedPeriod = period;
      break;
    }
  }
  const impliesYear = /(?:lpa|per\s+annum|p\.?a\.?(?![a-z]))/.test(haystack);

  for (const match of haystack.matchAll(rangePattern)) {
    const [whole, lowCurrency, lowNumber, lowUnit, highCurrency, highNumber, highUnit] = match;

    // A range written "18-24 LPA" puts the unit only on the second figure, and
    // "₹20L - 30L" the currency only on the first, so each side inherits what
    // the other states. These use `||` rather than `??`: an optional group
    // inside a capturing group matches the empty string, not undefined.
    const sharedUnit = (lowUnit ?? '').trim() || (highUnit ?? '').trim();
    const sharedCurrency = (lowCurrency ?? '').trim() || (highCurrency ?? '').trim();

    if (!isCredible(whole, sharedCurrency, sharedUnit)) {
      continue;
    }

    const lowFactor = factorFor((lowUnit ?? '').trim() || sharedUnit);
    const highFactor = factorFor((highUnit ?? '').trim() || sharedUnit);
    if (lowFactor === null || highFactor === null) {
      continue;
    }

    const low = parseGroupedNumber(lowNumber ?? '');
    const high = parseGroupedNumber(highNumber ?? '');
    if (low === null || high === null) {
      continue;
    }

    const currency = currencyFor(sharedCurrency);
    return normalizeSalary(
      {
        min: low * lowFactor,
        max: high * highFactor,
        currency: currency ?? 'INR',
        period: statedPeriod ?? (impliesYear ? 'year' : 'year'),
      },
      { defaultCurrency: currency ?? 'INR', defaultPeriod: statedPeriod ?? 'year' },
    );
  }

  for (const match of haystack.matchAll(singlePattern)) {
    const [whole, currencyText, numberText, unitText] = match;
    if (!isCredible(whole, currencyText, unitText)) {
      continue;
    }
    const factor = factorFor(unitText);
    const value = parseGroupedNumber(numberText ?? '');
    if (factor === null || value === null) {
      continue;
    }
    const amount = value * factor;
    // A bare figure under a thousand with no magnitude word is a count, not pay.
    if (amount < 1000) {
      continue;
    }

    const currency = currencyFor(currencyText ?? '') ?? 'INR';
    // "up to 45 lakhs" states a ceiling and "from 20 LPA" a floor; reporting
    // either as both bounds would make the dashboard's salary filter lie.
    const before = haystack.slice(Math.max(0, (match.index ?? 0) - 24), match.index ?? 0);
    const ceilingOnly = /(?:up\s*to|upto|max(?:imum)?(?:\s+of)?|under|below)\s*$/.test(before);
    const floorOnly =
      /(?:from|starting(?:\s+at|\s+from)?|min(?:imum)?(?:\s+of)?|at\s+least|above)\s*$/.test(
        before,
      );

    return normalizeSalary(
      {
        min: ceilingOnly ? null : amount,
        max: floorOnly ? null : amount,
        currency,
        period: statedPeriod ?? 'year',
      },
      { defaultCurrency: currency, defaultPeriod: statedPeriod ?? 'year' },
    );
  }

  return null;
}

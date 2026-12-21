// @ts-check

/**
 * Formatting for the dashboard.
 *
 * Dates are formatted in the reader's own locale and timezone rather than UTC.
 * Everything stored is UTC, which is right for storage, but "posted 2 days ago"
 * is what a person wants from a job board, and a date that reads as yesterday in
 * UTC and today in IST is confusing in exactly the place it matters.
 */

/**
 * How long ago, in words.
 *
 * `Intl.RelativeTimeFormat` rather than a hand-rolled ladder: it handles the
 * singular and the locale, and it is in every browser this runs in.
 *
 * @param {string} instant - an ISO-8601 instant
 * @param {Date} [now] - the reference time, injected for tests
 * @param {string} [locale] - the locale
 * @returns {string} e.g. "2 days ago"
 */
export function timeAgo(instant, now = new Date(), locale = 'en-IN') {
  const then = new Date(instant);
  if (Number.isNaN(then.getTime())) {
    return 'unknown';
  }

  const seconds = (then.getTime() - now.getTime()) / 1000;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });

  /** @type {[Intl.RelativeTimeFormatUnit, number][]} */
  const units = [
    ['year', 60 * 60 * 24 * 365],
    ['month', 60 * 60 * 24 * 30],
    ['week', 60 * 60 * 24 * 7],
    ['day', 60 * 60 * 24],
    ['hour', 60 * 60],
    ['minute', 60],
  ];

  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) {
      return format.format(Math.round(seconds / size), unit);
    }
  }
  return format.format(0, 'second');
}

/**
 * A date for an axis tick: short, and without the year unless it is needed.
 *
 * @param {string} dateKey - a `YYYY-MM-DD` date
 * @param {string} [locale] - the locale
 * @returns {string} e.g. "19 Dec"
 */
export function shortDate(dateKey, locale = 'en-IN') {
  // Parsed as UTC on purpose. A date key is a calendar day, not an instant, and
  // `new Date('2026-12-19')` is already UTC midnight; formatting it in a timezone
  // behind UTC would show the 18th.
  const date = new Date(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return dateKey;
  }
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * A salary range, in the compact form Indian listings use.
 *
 * @param {import('@job-radar/core').Salary | null} salary - the salary
 * @returns {string | null} e.g. "₹18L–25L a year", or null when there is none
 */
export function formatSalary(salary) {
  if (!salary || (salary.min === null && salary.max === null)) {
    return null;
  }

  // Every member of SALARY_PERIODS, 'week' included — an earlier draft omitted it
  // and a weekly salary would have rendered with no period at all.
  const period = {
    year: 'a year',
    month: 'a month',
    week: 'a week',
    day: 'a day',
    hour: 'an hour',
  }[salary.period];
  const parts = [salary.min, salary.max]
    .filter((amount) => amount !== null)
    .map((amount) => compactAmount(/** @type {number} */ (amount), salary.currency));

  const range = parts.length === 2 && parts[0] !== parts[1] ? parts.join('–') : parts[0];
  // No "(estimated)" suffix: Adzuna's salary_is_predicted flag is dropped during
  // normalization and never reaches the published posting, so the dashboard has
  // no way to tell a quoted salary from a predicted one. Claiming either would
  // be inventing it.
  return `${range}${period ? ` ${period}` : ''}`;
}

/**
 * An amount in lakhs or crores for rupees, and plainly otherwise.
 *
 * "₹25L" is how an Indian salary is written and read; "₹2,500,000" is not, and
 * "₹2.5M" is a different convention again.
 *
 * @param {number} amount - the amount
 * @param {string} currency - the ISO currency code
 * @returns {string} the formatted amount
 */
export function compactAmount(amount, currency) {
  if (currency !== 'INR') {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
      notation: 'compact',
    }).format(amount);
  }

  if (amount >= 10_000_000) {
    return `₹${trimZero(amount / 10_000_000)}Cr`;
  }
  if (amount >= 100_000) {
    return `₹${trimZero(amount / 100_000)}L`;
  }
  if (amount >= 1000) {
    return `₹${trimZero(amount / 1000)}K`;
  }
  return `₹${Math.round(amount)}`;
}

/**
 * One decimal place, but not a trailing ".0".
 *
 * @param {number} value - the value
 * @returns {string} the trimmed number
 */
function trimZero(value) {
  return value.toFixed(1).replace(/\.0$/, '');
}

/**
 * A percentage change, signed.
 *
 * @param {number | null} change - the change, as a fraction
 * @returns {string | null} e.g. "+24%", or null when there is no comparison
 */
export function formatChange(change) {
  if (change === null || !Number.isFinite(change)) {
    return null;
  }
  const percent = Math.round(change * 100);
  return `${percent > 0 ? '+' : ''}${percent}%`;
}

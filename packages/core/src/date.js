// @ts-check

/**
 * Date helpers. Every date key in this project is UTC: the pipeline runs in
 * Lambda, the dashboard is read from several time zones, and a key that shifts
 * with the viewer's offset would put the same posting in two different buckets.
 */

/**
 * The `YYYY-MM-DD` key for an instant, in UTC.
 *
 * @param {string | number | Date} instant - ISO string, epoch milliseconds or Date
 * @returns {string} the UTC date key
 * @throws {Error} when the instant cannot be parsed
 */
export function toDateKey(instant) {
  const date = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`toDateKey: cannot parse ${JSON.stringify(instant)}`);
  }
  return date.toISOString().slice(0, 10);
}

/**
 * The epoch-second timestamp `days` days after `from`, for DynamoDB TTL.
 *
 * @param {number} days - number of days to add
 * @param {string | number | Date} [from] - starting instant; defaults to now
 * @returns {number} whole epoch seconds
 */
export function expiresAfterDays(days, from = new Date()) {
  const date = from instanceof Date ? from : new Date(from);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`expiresAfterDays: cannot parse ${JSON.stringify(from)}`);
  }
  return Math.floor(date.getTime() / 1000) + Math.round(days * 86_400);
}

/**
 * The list of UTC date keys covering the `days` days ending at `end`,
 * oldest first and with no gaps.
 *
 * Trend series need a dense axis: a day on which a skill was not mentioned has
 * to appear with a count of zero, or the chart draws a straight line across the
 * gap and implies demand that was never there.
 *
 * @param {number} days - window length in days, at least 1
 * @param {string | number | Date} [end] - last day of the window; defaults to now
 * @returns {string[]} date keys, oldest first
 */
export function dateKeyRange(days, end = new Date()) {
  if (!Number.isInteger(days) || days < 1) {
    throw new Error(`dateKeyRange: days must be a positive integer, got ${days}`);
  }
  const last = end instanceof Date ? end : new Date(end);
  if (Number.isNaN(last.getTime())) {
    throw new Error(`dateKeyRange: cannot parse ${JSON.stringify(end)}`);
  }

  /** @type {string[]} */
  const keys = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    keys.push(toDateKey(last.getTime() - offset * 86_400_000));
  }
  return keys;
}

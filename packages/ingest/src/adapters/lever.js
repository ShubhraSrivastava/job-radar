// @ts-check

import { z } from 'zod';

import { fetchJson } from '../http/fetch-json.js';
import { htmlToText } from '../normalize/html.js';
import { isIndianLocation } from '../normalize/location.js';
import { buildPosting, toInstant } from '../normalize/posting.js';

/** Lever's public postings API roots, by instance. */
export const LEVER_BASE = /** @type {const} */ ({
  global: 'https://api.lever.co/v0/postings',
  eu: 'https://api.eu.lever.co/v0/postings',
});

/** This adapter's source slug. */
export const SOURCE = 'lever';

/**
 * Lever's pay intervals, mapped onto our periods.
 *
 * `one-time` is deliberately absent: a single fixed payment is not a rate, and
 * recording it as a yearly figure would be a lie. Such postings get no salary.
 */
const INTERVAL_PERIOD = /** @type {Record<string, import('@job-radar/core').Salary['period']>} */ ({
  'per-year-salary': 'year',
  'per-month-salary': 'month',
  'per-week-salary': 'week',
  'per-day-salary': 'day',
  'per-hour-wage': 'hour',
});

/**
 * Lever's `workplaceType`, mapped onto our work modes.
 *
 * The API returns `onsite`, although Lever's documentation writes it `on-site`;
 * both are accepted so a docs-matching value would not silently become
 * `unknown`. `unspecified` means the board did not answer, which is exactly what
 * `unknown` means here — the text detector then gets its turn.
 */
const WORKPLACE_MODE = /** @type {Record<string, import('@job-radar/core').WorkMode>} */ ({
  remote: 'remote',
  hybrid: 'hybrid',
  onsite: 'onsite',
  'on-site': 'onsite',
});

/** One posting on a Lever board. */
const leverPostingSchema = z.looseObject({
  id: z.string().min(1),
  text: z.string().min(1),
  hostedUrl: z.string().optional(),
  applyUrl: z.string().optional(),
  /** Undocumented but present on every posting: epoch milliseconds. */
  createdAt: z.number().optional(),
  workplaceType: z.string().optional(),
  country: z.string().nullish(),
  descriptionPlain: z.string().optional(),
  additionalPlain: z.string().optional(),
  lists: z
    .array(z.looseObject({ text: z.string().optional(), content: z.string().optional() }))
    .optional(),
  categories: z
    .looseObject({
      location: z.string().nullish(),
      allLocations: z.array(z.string()).optional(),
      department: z.string().nullish(),
      team: z.string().nullish(),
      commitment: z.string().nullish(),
    })
    .nullish(),
  salaryRange: z
    .looseObject({
      min: z.number().optional(),
      max: z.number().optional(),
      currency: z.string().optional(),
      interval: z.string().optional(),
    })
    .nullish(),
});

/** A page of postings. Lever answers with a bare array, which its docs omit. */
const leverResponseSchema = z.array(z.unknown());

/**
 * The full advert text.
 *
 * Lever splits a posting into an intro (`descriptionPlain`), a set of titled
 * lists — "Skill Set:", "Within 3 Months" — each with HTML content, and a
 * closing `additionalPlain`. The skills live in the lists, so reading only the
 * description would miss almost everything worth counting.
 *
 * @param {z.infer<typeof leverPostingSchema>} posting - the raw posting
 * @returns {string} the advert as plain text
 */
function descriptionOf(posting) {
  const parts = [posting.descriptionPlain ?? ''];
  for (const list of posting.lists ?? []) {
    parts.push(list.text ?? '', htmlToText(list.content));
  }
  parts.push(posting.additionalPlain ?? '');
  return parts.filter((part) => part.trim() !== '').join('\n\n');
}

/**
 * Pay as the board states it, or null.
 *
 * @param {z.infer<typeof leverPostingSchema>} posting - the raw posting
 * @returns {import('@job-radar/core').Salary | null} the salary, when quoted
 */
function salaryOf(posting) {
  const range = posting.salaryRange;
  if (!range) {
    return null;
  }
  const period = INTERVAL_PERIOD[String(range.interval ?? '')];
  const currency = String(range.currency ?? '');
  if (!period || !/^[A-Z]{3}$/.test(currency)) {
    return null;
  }
  const min = typeof range.min === 'number' && range.min > 0 ? range.min : null;
  const max = typeof range.max === 'number' && range.max > 0 ? range.max : null;
  if (min === null && max === null) {
    return null;
  }
  return { min, max, currency, period };
}

/**
 * Every location string a posting carries.
 *
 * @param {z.infer<typeof leverPostingSchema>} posting - the raw posting
 * @returns {string[]} the location strings, most specific first
 */
function locationsOf(posting) {
  const names = [
    posting.categories?.location,
    ...(posting.categories?.allLocations ?? []),
    posting.country,
  ];
  return names.filter(
    /** @returns {value is string} */ (value) => typeof value === 'string' && value.trim() !== '',
  );
}

/**
 * Build a page URL.
 *
 * @param {object} input - request parts
 * @param {string} input.base - the instance root
 * @param {string} input.token - the board token
 * @param {number} input.skip - how many postings to skip
 * @param {number} input.limit - page size
 * @returns {string} the request URL
 */
export function postingsUrl({ base, token, skip, limit }) {
  const url = new URL(`${base}/${encodeURIComponent(token)}`);
  url.searchParams.set('mode', 'json');
  url.searchParams.set('skip', String(skip));
  url.searchParams.set('limit', String(limit));
  return url.toString();
}

/**
 * Fetch postings from the configured Lever boards.
 *
 * Unlike Greenhouse, Lever really does page: `skip` and `limit` were verified
 * against a live board and move the window as documented.
 *
 * @param {import('../config/sources-schema.js').LeverSourceConfig & { defaults: { timeoutMs: number, maxRetries: number } }} config - source config merged with the file defaults
 * @param {object} deps - injected dependencies
 * @param {typeof fetchJson} [deps.fetchJson] - the JSON client
 * @param {() => Promise<void>} [deps.waitTurn] - rate limiter
 * @param {Date} [deps.now] - the fetch instant
 * @param {import('./index.js').AdapterLogger} [deps.logger] - where warnings go
 * @returns {Promise<import('./adzuna.js').FetchResult>} the postings and what was skipped
 */
export async function fetchPostings(config, deps) {
  const { fetchJson: get = fetchJson, waitTurn, now = new Date(), logger = console } = deps;

  const base = LEVER_BASE[config.region];

  /** @type {import('@job-radar/core').Posting[]} */
  const postings = [];
  const seen = new Set();
  /** @type {import('./adzuna.js').FetchStats} */
  const stats = {
    requests: 0,
    received: 0,
    skipped: 0,
    duplicates: 0,
    failedRequests: 0,
    reasons: [],
  };

  for (const board of config.boards) {
    for (let page = 0; page < config.maxPages; page += 1) {
      stats.requests += 1;
      // eslint-disable-next-line no-await-in-loop -- requests go one at a time, so the rate limiter and the API both hold
      const body = await get(
        postingsUrl({ base, token: board.token, skip: page * config.limit, limit: config.limit }),
        { timeoutMs: config.defaults.timeoutMs, maxRetries: config.defaults.maxRetries },
        { waitTurn, logger },
      );

      const parsed = leverResponseSchema.safeParse(body);
      if (!parsed.success) {
        throw new Error(`lever board "${board.token}" returned an unexpected response shape`);
      }

      stats.received += parsed.data.length;

      for (const item of parsed.data) {
        const posting = leverPostingSchema.safeParse(item);
        if (!posting.success) {
          stats.skipped += 1;
          stats.reasons.push(
            `lever ${board.token} item rejected: ${posting.error.issues[0]?.message ?? 'invalid'}`,
          );
          continue;
        }

        const locations = locationsOf(posting.data);
        const workModeHint = WORKPLACE_MODE[String(posting.data.workplaceType ?? '')];
        const isRemote = workModeHint === 'remote';
        if (
          config.locationFilter === 'india' &&
          !locations.some(isIndianLocation) &&
          !(isRemote && locations.length === 0)
        ) {
          continue;
        }

        const externalId = `${board.token}-${posting.data.id}`;
        if (seen.has(externalId)) {
          stats.duplicates += 1;
          continue;
        }

        try {
          postings.push(
            buildPosting(
              {
                source: SOURCE,
                externalId,
                title: posting.data.text,
                company: board.company,
                location: locations[0] ?? '',
                description: descriptionOf(posting.data),
                url: posting.data.hostedUrl ?? posting.data.applyUrl ?? '',
                postedAt: toInstant(posting.data.createdAt) ?? now.toISOString(),
                salary: salaryOf(posting.data),
                workModeHint,
              },
              { now },
            ),
          );
          seen.add(externalId);
        } catch (error) {
          stats.skipped += 1;
          stats.reasons.push(error instanceof Error ? error.message : String(error));
        }
      }

      if (parsed.data.length < config.limit) {
        break;
      }
    }
  }

  if (stats.skipped > 0) {
    logger.warn(`lever: skipped ${stats.skipped} of ${stats.received} items`);
  }

  return { postings, stats };
}

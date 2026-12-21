// @ts-check

import { z } from 'zod';

import { fetchJson } from '../http/fetch-json.js';
import { buildPosting, toInstant } from '../normalize/posting.js';

/** Adzuna's API root. */
export const ADZUNA_BASE = 'https://api.adzuna.com/v1/api';

/** This adapter's source slug. */
export const SOURCE = 'adzuna';

/**
 * Adzuna truncates `description` to 500 characters server-side.
 *
 * Its own OpenAPI schema says so, and live responses confirm it. There is no
 * parameter to ask for more and no per-job detail endpoint, so every Adzuna
 * posting carries `descriptionTruncatedBySource: true` and the dashboard can
 * say why this source reports fewer skills per posting than the boards do.
 */
const DESCRIPTION_IS_TRUNCATED = true;

/**
 * Currency per Adzuna country.
 *
 * Adzuna returns bare numbers with no currency field, so the country decides.
 * Only the countries this project might plausibly query are listed; an
 * unlisted country yields no salary rather than a wrong one.
 */
const COUNTRY_CURRENCY = /** @type {Record<string, string>} */ ({
  in: 'INR',
  gb: 'GBP',
  us: 'USD',
  au: 'AUD',
  ca: 'CAD',
  sg: 'SGD',
  de: 'EUR',
  fr: 'EUR',
  nl: 'EUR',
  es: 'EUR',
  it: 'EUR',
  at: 'EUR',
  be: 'EUR',
  br: 'BRL',
  ch: 'CHF',
  mx: 'MXN',
  nz: 'NZD',
  pl: 'PLN',
  za: 'ZAR',
});

/**
 * One job in an Adzuna search response.
 *
 * Loose on purpose: `title` and `redirect_url` are the only fields we cannot
 * work without. Everything else is optional so that one odd record is skipped
 * at `buildPosting` with a reason, rather than failing the whole page here.
 */
const adzunaJobSchema = z.looseObject({
  id: z.union([z.string(), z.number()]),
  title: z.string().min(1),
  description: z.string().optional(),
  created: z.string().optional(),
  redirect_url: z.string().optional(),
  company: z.looseObject({ display_name: z.string().optional() }).optional(),
  location: z
    .looseObject({ display_name: z.string().optional(), area: z.array(z.string()).optional() })
    .optional(),
  salary_min: z.number().optional(),
  salary_max: z.number().optional(),
  /** Adzuna sends the string `'1'`, not a boolean, when the figure is estimated. */
  salary_is_predicted: z.union([z.string(), z.number()]).optional(),
  contract_time: z.string().optional(),
});

/** An Adzuna search response. */
const adzunaResponseSchema = z.looseObject({
  count: z.number().optional(),
  results: z.array(z.unknown()),
});

/**
 * Pay as Adzuna states it, or null.
 *
 * `salary_is_predicted` marks a figure Adzuna's own Jobsworth model guessed from
 * the advert's text rather than one the employer quoted. Those are dropped: this
 * project reports what postings say about pay, and mixing in a third party's
 * estimate would make the figures impossible to interpret.
 *
 * @param {z.infer<typeof adzunaJobSchema>} job - the raw job
 * @param {string} country - the Adzuna country code queried
 * @returns {import('@job-radar/core').Salary | null} the salary, when quoted
 */
function salaryOf(job, country) {
  if (String(job.salary_is_predicted ?? '') === '1') {
    return null;
  }
  const currency = COUNTRY_CURRENCY[country];
  if (!currency) {
    return null;
  }
  const min = typeof job.salary_min === 'number' && job.salary_min > 0 ? job.salary_min : null;
  const max = typeof job.salary_max === 'number' && job.salary_max > 0 ? job.salary_max : null;
  if (min === null && max === null) {
    return null;
  }
  // Adzuna annualises every figure it publishes, whatever the advert quoted.
  return { min, max, currency, period: /** @type {const} */ ('year') };
}

/**
 * The best location string Adzuna gives us.
 *
 * `display_name` is usually "Bengaluru, Bangalore" or similar; `area` is the
 * hierarchy from country down, so its tail is the most specific place.
 *
 * @param {z.infer<typeof adzunaJobSchema>} job - the raw job
 * @returns {string} a location string, possibly empty
 */
function locationOf(job) {
  const display = job.location?.display_name;
  if (typeof display === 'string' && display.trim() !== '') {
    return display;
  }
  const area = job.location?.area ?? [];
  return area.length > 0 ? [...area].reverse().join(', ') : '';
}

/**
 * Build one search URL.
 *
 * `app_id` and `app_key` are query parameters, which is why every URL that
 * reaches a log goes through `redactUrl` first.
 *
 * @param {object} input - request parts
 * @param {string} input.country - Adzuna country code
 * @param {number} input.page - 1-based page number
 * @param {{ what: string, where?: string, maxDaysOld?: number }} input.query - the search
 * @param {number} input.resultsPerPage - page size
 * @param {number} input.maxDaysOld - freshness window
 * @param {{ appId: string, appKey: string }} input.credentials - API credentials
 * @returns {string} the request URL
 */
export function searchUrl({ country, page, query, resultsPerPage, maxDaysOld, credentials }) {
  const url = new URL(`${ADZUNA_BASE}/jobs/${country}/search/${page}`);
  url.searchParams.set('app_id', credentials.appId);
  url.searchParams.set('app_key', credentials.appKey);
  url.searchParams.set('results_per_page', String(resultsPerPage));
  url.searchParams.set('what', query.what);
  if (query.where) {
    url.searchParams.set('where', query.where);
  }
  url.searchParams.set('max_days_old', String(query.maxDaysOld ?? maxDaysOld));
  url.searchParams.set('content-type', 'application/json');
  return url.toString();
}

/**
 * @typedef {object} FetchStats
 * @property {number} requests - HTTP requests made
 * @property {number} received - items the API returned
 * @property {number} skipped - items that could not be normalized
 * @property {number} duplicates - items already seen in this run
 * @property {number} failedRequests - requests that failed and were tolerated
 * @property {string[]} reasons - one line per skipped item, for the log
 */

/**
 * @typedef {object} FetchResult
 * @property {import('@job-radar/core').Posting[]} postings - normalized postings
 * @property {FetchStats} stats - what happened, for `meta.json`
 */

/**
 * Fetch postings from Adzuna.
 *
 * @param {import('../config/sources-schema.js').AdzunaSourceConfig & { defaults: { timeoutMs: number, maxRetries: number, maxDaysOld: number } }} config - source config merged with the file defaults
 * @param {object} deps - injected dependencies
 * @param {{ appId: string, appKey: string }} [deps.credentials] - from SSM at run time
 * @param {typeof fetchJson} [deps.fetchJson] - the JSON client
 * @param {() => Promise<void>} [deps.waitTurn] - rate limiter
 * @param {Date} [deps.now] - the fetch instant
 * @param {import('./index.js').AdapterLogger} [deps.logger] - where warnings go
 * @returns {Promise<FetchResult>} the postings and what was skipped
 */
export async function fetchPostings(config, deps) {
  const {
    credentials,
    fetchJson: get = fetchJson,
    waitTurn,
    now = new Date(),
    logger = console,
  } = deps;

  // Optional in the shared adapter type and checked here, because the worker
  // picks an adapter from a string at run time: that this one is only ever
  // reached with credentials is true but not statically provable. Failing with
  // this sentence beats putting `undefined` in app_id and reading a 410 back.
  if (!credentials) {
    throw new Error('adzuna adapter needs credentials; none were provided');
  }

  /** @type {import('@job-radar/core').Posting[]} */
  const postings = [];
  const seen = new Set();
  /** @type {FetchStats} */
  const stats = {
    requests: 0,
    received: 0,
    skipped: 0,
    duplicates: 0,
    failedRequests: 0,
    reasons: [],
  };

  for (const query of config.queries) {
    for (let page = 1; page <= config.maxPages; page += 1) {
      const url = searchUrl({
        country: config.country,
        page,
        query,
        resultsPerPage: config.resultsPerPage,
        maxDaysOld: config.defaults.maxDaysOld,
        credentials,
      });

      stats.requests += 1;
      // eslint-disable-next-line no-await-in-loop -- requests go one at a time, so the rate limiter and the API both hold
      const body = await get(
        url,
        { timeoutMs: config.defaults.timeoutMs, maxRetries: config.defaults.maxRetries },
        { waitTurn, logger },
      );

      const parsed = adzunaResponseSchema.safeParse(body);
      if (!parsed.success) {
        throw new Error(`adzuna returned an unexpected response shape for "${query.what}"`);
      }

      const items = parsed.data.results;
      stats.received += items.length;

      for (const item of items) {
        const job = adzunaJobSchema.safeParse(item);
        if (!job.success) {
          stats.skipped += 1;
          stats.reasons.push(`adzuna item rejected: ${job.error.issues[0]?.message ?? 'invalid'}`);
          continue;
        }
        const externalId = String(job.data.id);
        if (seen.has(externalId)) {
          // Adzuna's queries overlap by design ("react developer" in Bengaluru and
          // "senior fullstack engineer" in Bengaluru return many of the same jobs),
          // so this is expected, not a fault.
          stats.duplicates += 1;
          continue;
        }

        try {
          postings.push(
            buildPosting(
              {
                source: SOURCE,
                externalId,
                title: job.data.title,
                company: job.data.company?.display_name ?? 'Unknown',
                location: locationOf(job.data),
                description: job.data.description ?? '',
                url: job.data.redirect_url ?? '',
                postedAt: toInstant(job.data.created) ?? now.toISOString(),
                salary: salaryOf(job.data, config.country),
                descriptionTruncatedBySource: DESCRIPTION_IS_TRUNCATED,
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

      // A short page is the last page: Adzuna has no "next" link to follow.
      if (items.length < config.resultsPerPage) {
        break;
      }
    }
  }

  if (stats.skipped > 0) {
    logger.warn(`adzuna: skipped ${stats.skipped} of ${stats.received} items`);
  }

  return { postings, stats };
}

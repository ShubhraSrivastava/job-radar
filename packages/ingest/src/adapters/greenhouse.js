// @ts-check

import { z } from 'zod';

import { fetchJson } from '../http/fetch-json.js';
import { htmlToText } from '../normalize/html.js';
import { isIndianLocation } from '../normalize/location.js';
import { buildPosting, toInstant } from '../normalize/posting.js';

/** Greenhouse's public job-board API root. */
export const GREENHOUSE_BASE = 'https://boards-api.greenhouse.io/v1/boards';

/** This adapter's source slug. */
export const SOURCE = 'greenhouse';

/**
 * One job on a Greenhouse board.
 *
 * `content` is the description as escaped HTML. `first_published` is the real
 * posting date; `updated_at` moves whenever anyone touches the requisition, so
 * using it would make every edited job look new.
 */
const greenhouseJobSchema = z.looseObject({
  id: z.union([z.string(), z.number()]),
  title: z.string().min(1),
  content: z.string().optional(),
  absolute_url: z.string().optional(),
  company_name: z.string().optional(),
  first_published: z.string().nullish(),
  updated_at: z.string().nullish(),
  location: z.looseObject({ name: z.string().optional() }).nullish(),
  offices: z.array(z.looseObject({ name: z.string().optional() })).optional(),
});

/** A board's job list. */
const greenhouseResponseSchema = z.looseObject({
  jobs: z.array(z.unknown()),
});

/**
 * Every location string a job carries.
 *
 * A job's `location.name` is free text the recruiter typed; `offices` is the
 * structured list. Both are consulted when deciding whether a job is in India,
 * because boards are inconsistent about which one they fill in.
 *
 * @param {z.infer<typeof greenhouseJobSchema>} job - the raw job
 * @returns {string[]} the location strings, most specific first
 */
function locationsOf(job) {
  const names = [job.location?.name, ...(job.offices ?? []).map((office) => office.name)];
  return names.filter(
    /** @returns {value is string} */ (value) => typeof value === 'string' && value.trim() !== '',
  );
}

/**
 * Build a board's job-list URL.
 *
 * `content=true` is the expensive choice and a deliberate one. Without it the
 * response has no description at all, and the descriptions are the entire point:
 * skills are read out of them. The alternative is one extra request per job,
 * which for a 744-job board is 744 requests against a rate limit instead of a
 * single 9 MB response.
 *
 * @param {string} token - the board token, e.g. "databricks"
 * @returns {string} the request URL
 */
export function boardUrl(token) {
  return `${GREENHOUSE_BASE}/${encodeURIComponent(token)}/jobs?content=true`;
}

/**
 * Fetch postings from the configured Greenhouse boards.
 *
 * Greenhouse's job-list endpoint has no pagination: `page`, `per_page` and
 * `limit` were each tried against a 152-job board and all returned the full
 * list, so there is nothing to page through and no cursor to follow.
 *
 * No salary is returned. Pay lives in `pay_input_ranges` on the *single-job*
 * endpoint (`/jobs/{id}?pay_transparency=true`), in cents, and often as several
 * zone ranges per job; the list endpoint's `pay_transparency` field is null even
 * when those ranges exist. Fetching it would mean one request per job, so
 * Greenhouse postings carry `salary: null` until that trade is worth making.
 *
 * @param {import('../config/sources-schema.js').GreenhouseSourceConfig & { defaults: { timeoutMs: number, maxRetries: number } }} config - source config merged with the file defaults
 * @param {object} deps - injected dependencies
 * @param {typeof fetchJson} [deps.fetchJson] - the JSON client
 * @param {() => Promise<void>} [deps.waitTurn] - rate limiter
 * @param {Date} [deps.now] - the fetch instant
 * @param {import('./index.js').AdapterLogger} [deps.logger] - where warnings go
 * @returns {Promise<import('./adzuna.js').FetchResult>} the postings and what was skipped
 */
export async function fetchPostings(config, deps) {
  const { fetchJson: get = fetchJson, waitTurn, now = new Date(), logger = console } = deps;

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

  /** @type {string[]} */
  const failedBoards = [];

  for (const board of config.boards) {
    stats.requests += 1;

    // Assigned in the try and used only after it; the catch always continues.
    /** @type {import('zod').infer<typeof greenhouseResponseSchema>} */
    let parsed;
    try {
      // eslint-disable-next-line no-await-in-loop -- requests go one at a time, so the rate limiter and the API both hold
      const body = await get(
        boardUrl(board.token),
        { timeoutMs: config.defaults.timeoutMs, maxRetries: config.defaults.maxRetries },
        { waitTurn, logger },
      );

      const result = greenhouseResponseSchema.safeParse(body);
      if (!result.success) {
        throw new Error('unexpected response shape');
      }
      parsed = result.data;
    } catch (error) {
      // One board is one company. Boards are retired without notice — of the
      // slugs checked while writing this adapter, eight of fifteen already
      // 404ed — so letting one dead board abort the loop would throw away every
      // board after it and mark the whole source stale.
      failedBoards.push(board.token);
      stats.failedRequests += 1;
      stats.reasons.push(
        `greenhouse board "${board.token}" failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      logger.warn({
        event: 'greenhouse.board_failed',
        board: board.token,
        reason: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    stats.received += parsed.jobs.length;

    for (const item of parsed.jobs) {
      const job = greenhouseJobSchema.safeParse(item);
      if (!job.success) {
        stats.skipped += 1;
        stats.reasons.push(
          `greenhouse ${board.token} item rejected: ${job.error.issues[0]?.message ?? 'invalid'}`,
        );
        continue;
      }

      const locations = locationsOf(job.data);
      if (config.locationFilter === 'india' && !locations.some(isIndianLocation)) {
        // Not a skip: a Databricks job in Munich is a perfectly good posting that
        // simply is not part of this radar. Counting it as skipped would make the
        // source look broken in meta.json.
        continue;
      }

      const externalId = `${board.token}-${job.data.id}`;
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
              title: job.data.title,
              company: job.data.company_name ?? board.company,
              location: locations[0] ?? '',
              description: htmlToText(job.data.content),
              url: job.data.absolute_url ?? '',
              postedAt:
                toInstant(job.data.first_published) ??
                toInstant(job.data.updated_at) ??
                now.toISOString(),
              salary: null,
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
  }

  if (stats.skipped > 0) {
    logger.warn(`greenhouse: skipped ${stats.skipped} of ${stats.received} items`);
  }

  // Tolerating a dead board must not mean tolerating a dead API. If nothing
  // answered, this is a real failure and the worker should say so: the source
  // goes stale, the message is retried, and meta.json stops claiming it is fine.
  if (failedBoards.length > 0 && failedBoards.length === config.boards.length) {
    throw new Error(
      `greenhouse: every board failed (${failedBoards.join(', ')}); last reason: ${
        stats.reasons.at(-1) ?? 'unknown'
      }`,
    );
  }

  return { postings, stats };
}

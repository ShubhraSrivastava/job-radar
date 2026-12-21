// @ts-check

import {
  metaDocumentSchema,
  parseDocument,
  postingsDocumentSchema,
  trendsDocumentSchema,
} from '@job-radar/core';

/**
 * Loading the three published documents.
 *
 * They are plain files on CloudFront, so this is a `fetch` and a schema check —
 * no API, no credentials. The schema check is the point: these files are written
 * by a Lambda on a schedule, and a dashboard that renders half a malformed
 * document is worse than one that says the data is unreadable. `parseDocument`
 * also refuses a contract version this build does not understand, which is what
 * `DATA_CONTRACT_VERSION` exists for.
 *
 * In development the files come from `public/sample/`, written by
 * `npm run local:ingest`. That directory is generated and not committed, so a
 * fresh clone has no data until the runner has been run once; `missing` below is
 * that case, and the UI says so rather than showing an empty dashboard that
 * looks like a quiet job market.
 */

/** Where each document lives, relative to the dashboard's own origin. */
export const DOCUMENT_PATHS = /** @type {const} */ ({
  postings: 'postings.json',
  trends: 'trends.json',
  meta: 'meta.json',
});

/**
 * The directory the documents are served from.
 *
 * `data/` in production, because the publisher writes under that prefix and its
 * IAM policy allows nothing else. `sample/` in development, because that is
 * where the local runner writes and it keeps generated files out of the way of
 * anything real.
 *
 * @param {boolean} [isDev] - whether this is a dev build
 * @returns {string} the directory, with a trailing slash
 */
export function documentBase(isDev = import.meta.env?.DEV ?? false) {
  return isDev ? '/sample/' : '/data/';
}

/**
 * @template T
 * @typedef {{ ok: true, data: T } | { ok: false, reason: string, missing: boolean }} LoadResult
 */

/**
 * Fetch one document and validate it.
 *
 * @template T
 * @param {import('zod').ZodType<T>} schema - the document's schema
 * @param {string} path - the file name
 * @param {object} [deps] - injected dependencies
 * @param {typeof globalThis.fetch} [deps.fetch] - the fetcher
 * @param {string} [deps.base] - the directory to read from
 * @returns {Promise<LoadResult<T>>} the document, or why it could not be read
 */
export async function loadDocument(
  schema,
  path,
  { fetch = globalThis.fetch, base = documentBase() } = {},
) {
  /** @type {Response} */
  let response;
  try {
    response = await fetch(`${base}${path}`, { headers: { accept: 'application/json' } });
  } catch (error) {
    // A network failure, not a missing file: offline, or DNS, or the dev server
    // is not running. Worth distinguishing, because the advice differs.
    return { ok: false, reason: `could not reach ${path}: ${String(error)}`, missing: false };
  }

  if (response.status === 403 || response.status === 404) {
    // S3 behind OAC answers 403 for a key that is not there, because the bucket
    // policy grants GetObject without ListBucket. Both mean "not published yet".
    return { ok: false, reason: `${path} has not been published yet`, missing: true };
  }
  if (!response.ok) {
    return { ok: false, reason: `${path} returned ${response.status}`, missing: false };
  }

  /** @type {unknown} */
  let body;
  try {
    body = await response.json();
  } catch {
    // Most likely an HTML error page where JSON was expected.
    return { ok: false, reason: `${path} is not JSON`, missing: false };
  }

  const parsed = parseDocument(schema, body);
  return parsed.ok ? { ok: true, data: parsed.data } : { ...parsed, missing: false };
}

/**
 * @param {Parameters<typeof loadDocument>[2]} [deps] - injected dependencies
 * @returns {Promise<LoadResult<import('@job-radar/core').PostingsDocument>>} the postings
 */
export function loadPostings(deps) {
  return loadDocument(postingsDocumentSchema, DOCUMENT_PATHS.postings, deps);
}

/**
 * @param {Parameters<typeof loadDocument>[2]} [deps] - injected dependencies
 * @returns {Promise<LoadResult<import('@job-radar/core').TrendsDocument>>} the trends
 */
export function loadTrends(deps) {
  return loadDocument(trendsDocumentSchema, DOCUMENT_PATHS.trends, deps);
}

/**
 * @param {Parameters<typeof loadDocument>[2]} [deps] - injected dependencies
 * @returns {Promise<LoadResult<import('@job-radar/core').MetaDocument>>} the source health
 */
export function loadMeta(deps) {
  return loadDocument(metaDocumentSchema, DOCUMENT_PATHS.meta, deps);
}

// @ts-check

/**
 * Public surface of `@job-radar/ingest`.
 *
 * The source adapters and the HTTP, config and normalization helpers they rest
 * on. The Lambda handlers and the local runner land here at M3.
 */

export { DATA_CONTRACT_VERSION } from '@job-radar/core';

export { ADAPTERS, adapterFor, adzuna, greenhouse, lever } from './adapters/index.js';

export { loadSourcesConfig, sourceTasks } from './config/load-sources.js';
export {
  ADZUNA_COUNTRIES,
  enabledSources,
  parseSourcesConfig,
  sourcesConfigSchema,
} from './config/sources-schema.js';

export { HttpError, NetworkError, ParseError, isRetryable } from './http/errors.js';
export { createRateLimiter, defaultSleep } from './http/rate-limit.js';
export { backoffDelay, fetchJson, parseRetryAfter, redactUrl } from './http/fetch-json.js';

export { decodeEntities, htmlToText } from './normalize/html.js';
export { cityFromLocation, isIndianLocation } from './normalize/location.js';
export { POSTING_TTL_DAYS, buildPosting, toInstant } from './normalize/posting.js';

/** @typedef {import('./adapters/adzuna.js').FetchResult} FetchResult */
/** @typedef {import('./adapters/adzuna.js').FetchStats} FetchStats */
/** @typedef {import('./config/sources-schema.js').SourcesConfig} SourcesConfig */

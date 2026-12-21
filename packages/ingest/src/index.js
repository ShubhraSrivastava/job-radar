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

export { apiEnv, dispatcherEnv, publisherEnv, workerEnv } from './env.js';

export {
  POSTING_TTL_DAYS as POSTING_TTL,
  SKILL_COUNT_TTL_DAYS,
  postingKey,
  postingPartition,
  savedStateKey,
  skillCountKey,
  skillCountPartition,
  sourceStateKey,
} from './store/keys.js';
export {
  addSkillCounts,
  isConditionalCheckFailure,
  putPostingIfNew,
  savePostings,
  tallySkills,
} from './store/postings.js';
export { readSourceState, recordFailure, recordSuccess } from './store/source-state.js';
export { deleteSavedState, listSavedStates, putSavedState } from './store/saved.js';
export { readRecentPostings, readSkillCounts } from './store/read.js';

export {
  buildMetaDocument,
  buildPostingsDocument,
  buildTrendsDocument,
  changeRatio,
  trendWindow,
} from './publish/documents.js';

export { createLogger, runId } from './handlers/log.js';
export { dispatch } from './handlers/dispatcher.js';
export { processBatch, runSource } from './handlers/worker.js';
export { publish, putDocument, readAllSkillCounts } from './handlers/publisher.js';
export { handleRequest, postingIdFromPath, secretsMatch } from './handlers/api.js';

export { createMemoryBucket, createMemoryTable } from './local/memory-store.js';
export { runIngest } from './local/run-ingest.js';

/** @typedef {import('./adapters/adzuna.js').FetchResult} FetchResult */
/** @typedef {import('./adapters/adzuna.js').FetchStats} FetchStats */
/** @typedef {import('./config/sources-schema.js').SourcesConfig} SourcesConfig */
/** @typedef {import('./store/postings.js').SkillTally} SkillTally */
/** @typedef {import('./store/source-state.js').SourceState} SourceState */
/** @typedef {import('./handlers/worker.js').SourceRunResult} SourceRunResult */

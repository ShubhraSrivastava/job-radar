// @ts-check

import * as adzuna from './adzuna.js';
import * as greenhouse from './greenhouse.js';
import * as lever from './lever.js';

/**
 * The adapter registry.
 *
 * Keyed by source slug so the worker can look up an adapter from an SQS message
 * without a switch statement that has to be edited in two places. Adding a
 * source means adding a file and one line here.
 */
export const ADAPTERS = /** @type {const} */ ({
  adzuna: adzuna.fetchPostings,
  greenhouse: greenhouse.fetchPostings,
  lever: lever.fetchPostings,
});

/** @typedef {keyof typeof ADAPTERS} SourceSlug */

/**
 * What an adapter logs to.
 *
 * A string or a structured event, because the adapters do both: a one-line
 * summary reads better as prose, while a per-endpoint failure is worth
 * filtering on in Logs Insights.
 *
 * @typedef {{ warn: (event: string | Record<string, unknown>) => void }} AdapterLogger
 */

/**
 * What every adapter is handed.
 *
 * Typed rather than left as `any`. The `any` that used to be here is why the
 * checker stayed silent while the adapters logged plain strings into a logger
 * that only took objects, and every such line reached CloudWatch as one key per
 * character.
 *
 * @typedef {object} AdapterDeps
 * @property {typeof import('../http/fetch-json.js').fetchJson} [fetchJson] - the JSON client
 * @property {() => Promise<void>} [waitTurn] - rate limiter
 * @property {Date} [now] - the fetch instant
 * @property {AdapterLogger} [logger] - where warnings go
 * @property {{ appId: string, appKey: string }} [credentials] - for sources that need a key
 */

/**
 * The shape every adapter shares.
 *
 * `config` is deliberately loose. The worker picks an adapter from a string at
 * run time, so which config type applies is not knowable statically; the
 * discriminated union in `sources-schema.js` is what guarantees the right shape
 * reaches the right adapter, and each adapter's own JSDoc names what it expects.
 * `deps`, by contrast, is the same for all three and so is typed.
 *
 * @typedef {(config: any, deps: AdapterDeps) => Promise<import('./adzuna.js').FetchResult>} Adapter
 */

/**
 * The adapter for a source.
 *
 * @param {string} source - the source slug
 * @returns {Adapter} the adapter's fetch function
 * @throws {Error} when no adapter is registered for that slug
 */
export function adapterFor(source) {
  // `Object.hasOwn`, not a truthiness check: a plain object inherits
  // `toString`, `constructor` and friends, so `ADAPTERS['toString']` would
  // otherwise hand the worker `Object.prototype.toString` and it would happily
  // call it with a config and get a string back instead of postings.
  if (!Object.hasOwn(ADAPTERS, source)) {
    throw new Error(`no adapter for source "${source}"`);
  }
  return ADAPTERS[/** @type {SourceSlug} */ (source)];
}

export { adzuna, greenhouse, lever };

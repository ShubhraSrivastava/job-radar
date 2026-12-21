// @ts-check

import { readFileSync } from 'node:fs';

/**
 * Read a recorded fixture.
 *
 * Fixtures are read from disk rather than inlined so that a response recorded
 * from a live API stays byte-for-byte what the API sent. `greenhouse-jobs.json`
 * and `lever-postings.json` are real recorded responses; the Adzuna files are
 * derived from Adzuna's published OpenAPI schema and say so in their own
 * `__fixture_note` field, because the API needs credentials this project does
 * not hold yet.
 *
 * @param {string} name - the file name inside `tests/fixtures`
 * @returns {unknown} the parsed JSON
 */
export function loadFixture(name) {
  const url = new URL(`../fixtures/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

/**
 * A `fetchJson` stand-in that answers from a queue and records its calls.
 *
 * Adapters take `fetchJson` as a dependency precisely so tests can do this: no
 * network, no `vi.mock`, and the URLs the adapter built are available for
 * assertion afterwards.
 *
 * @param {unknown[]} responses - one entry per expected request, in order
 * @returns {((url: string) => Promise<unknown>) & { calls: string[] }} the stub
 */
export function stubFetchJson(responses) {
  const queue = [...responses];
  /** @type {string[]} */
  const calls = [];

  /**
   * @param {string} url - the requested URL
   * @returns {Promise<unknown>} the next queued response
   */
  const stub = async (url) => {
    calls.push(url);
    if (queue.length === 0) {
      throw new Error(`stubFetchJson: unexpected request to ${url}`);
    }
    const next = queue.shift();
    if (next instanceof Error) {
      throw next;
    }
    return next;
  };

  return Object.assign(stub, { calls });
}

/** A fixed instant, so `fetchedAt` and `expiresAt` are deterministic. */
export const FIXED_NOW = new Date('2026-12-20T10:00:00.000Z');

/** A logger that swallows output and records it. */
export function recordingLogger() {
  /** @type {string[]} */
  const warnings = [];
  return {
    warnings,
    /** @param {...unknown} args - the message */
    warn(...args) {
      warnings.push(args.map(String).join(' '));
    },
  };
}

// @ts-check

import { HttpError, NetworkError, ParseError, isRetryable } from './errors.js';
import { defaultSleep } from './rate-limit.js';

/** How much of a failing response body to keep for the log. */
const BODY_SNIPPET_LENGTH = 300;

/** Upper bound on a single backoff wait, so a long Retry-After cannot stall a Lambda. */
const MAX_BACKOFF_MS = 20_000;

/**
 * Strip credentials out of a URL before it reaches a log or an error message.
 *
 * Adzuna takes `app_id` and `app_key` as query parameters, so every Adzuna URL
 * is a secret. CLAUDE.md's rule is no secrets in logs, and this is the single
 * place that rule has to hold.
 *
 * @param {string} url - the URL as requested
 * @returns {string} the URL with sensitive parameter values replaced
 */
export function redactUrl(url) {
  try {
    const parsed = new URL(url);
    for (const key of ['app_id', 'app_key', 'key', 'api_key', 'apikey', 'token', 'access_token']) {
      if (parsed.searchParams.has(key)) {
        parsed.searchParams.set(key, 'REDACTED');
      }
    }
    return parsed.toString();
  } catch {
    return '[unparseable url]';
  }
}

/**
 * How long to wait before attempt number `attempt`.
 *
 * Exponential with full jitter. The jitter matters because the dispatcher fans
 * out one SQS message per source and the workers would otherwise retry in
 * lockstep against the same host.
 *
 * A `Retry-After` header wins over the computed value, since the server is
 * telling us what it wants — capped, because a server is free to ask for
 * minutes and a Lambda is not free to wait them.
 *
 * @param {number} attempt - 1 for the first retry
 * @param {object} [options] - options
 * @param {number} [options.baseMs] - delay before the first retry
 * @param {number | null} [options.retryAfterMs] - what the server asked for
 * @param {() => number} [options.random] - randomness, injected for tests
 * @returns {number} milliseconds to wait
 */
export function backoffDelay(
  attempt,
  { baseMs = 500, retryAfterMs = null, random = Math.random } = {},
) {
  if (retryAfterMs !== null && retryAfterMs > 0) {
    return Math.min(retryAfterMs, MAX_BACKOFF_MS);
  }
  const ceiling = Math.min(baseMs * 2 ** (attempt - 1), MAX_BACKOFF_MS);
  return Math.round(ceiling * random());
}

/**
 * Read `Retry-After`, which may be seconds or an HTTP date.
 *
 * @param {{ get: (name: string) => string | null }} headers - response headers
 * @param {() => number} now - clock
 * @returns {number | null} milliseconds to wait, or null when absent or unusable
 */
export function parseRetryAfter(headers, now) {
  const raw = headers.get('retry-after');
  if (raw === null || raw.trim() === '') {
    return null;
  }
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds)) {
    return seconds >= 0 ? seconds * 1000 : null;
  }
  const at = Date.parse(raw);
  if (Number.isNaN(at)) {
    return null;
  }
  const delta = at - now();
  return delta > 0 ? delta : null;
}

/**
 * @typedef {object} FetchDeps
 * @property {typeof globalThis.fetch} [fetch] - HTTP client; tests inject a stub
 * @property {(ms: number) => Promise<void>} [sleep] - delay between retries
 * @property {() => number} [now] - clock
 * @property {() => number} [random] - jitter source
 * @property {{ warn: (event: Record<string, unknown>) => void }} [logger] - structured logger
 * @property {() => Promise<void>} [waitTurn] - rate-limit gate, awaited before each attempt
 */

/**
 * GET a URL and parse JSON, with a timeout and bounded retries.
 *
 * Every dependency that touches the outside world is injectable, so the tests
 * never open a socket — which is CLAUDE.md's rule, and also the only way to
 * test the retry paths at all.
 *
 * @param {string} url - the URL to request
 * @param {object} [options] - options
 * @param {number} [options.timeoutMs] - per-attempt timeout
 * @param {number} [options.maxRetries] - retries after the first attempt
 * @param {number} [options.baseBackoffMs] - delay before the first retry
 * @param {Record<string, string>} [options.headers] - extra request headers
 * @param {FetchDeps} [deps] - injected dependencies
 * @returns {Promise<unknown>} the parsed JSON body
 * @throws {HttpError | NetworkError | ParseError} when every attempt fails
 */
export async function fetchJson(url, options = {}, deps = {}) {
  const { timeoutMs = 15_000, maxRetries = 3, baseBackoffMs = 500, headers = {} } = options;
  const {
    fetch: fetchImpl = globalThis.fetch,
    sleep = defaultSleep,
    now = Date.now,
    random = Math.random,
    logger = { warn: () => {} },
    waitTurn = async () => {},
  } = deps;

  const safeUrl = redactUrl(url);
  /** @type {unknown} */
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (attempt > 0) {
      const retryAfterMs = lastError instanceof HttpError ? (lastError.retryAfterMs ?? null) : null;
      const delay = backoffDelay(attempt, { baseMs: baseBackoffMs, retryAfterMs, random });
      logger.warn({
        event: 'http.retry',
        url: safeUrl,
        attempt,
        delayMs: delay,
        reason: lastError instanceof Error ? lastError.message : 'unknown',
      });
      // eslint-disable-next-line no-await-in-loop -- retries are a sequence of waits by definition
      await sleep(delay);
    }

    // eslint-disable-next-line no-await-in-loop -- the rate-limit gate must be taken before each attempt
    await waitTurn();

    try {
      // eslint-disable-next-line no-await-in-loop -- one attempt at a time is the whole point of a retry loop
      return await attemptOnce(url, safeUrl, { timeoutMs, headers }, { fetch: fetchImpl, now });
    } catch (error) {
      lastError = error;
      if (!isRetryable(error) || attempt === maxRetries) {
        throw error;
      }
    }
  }

  /* c8 ignore next -- the loop always returns or throws */
  throw lastError;
}

/**
 * One attempt: fetch, check the status, parse the body.
 *
 * @param {string} url - the real URL, credentials included
 * @param {string} safeUrl - the redacted URL, for errors and logs
 * @param {{ timeoutMs: number, headers: Record<string, string> }} options - request options
 * @param {{ fetch: typeof globalThis.fetch, now: () => number }} deps - injected dependencies
 * @returns {Promise<unknown>} the parsed JSON body
 */
async function attemptOnce(url, safeUrl, { timeoutMs, headers }, { fetch: fetchImpl, now }) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  /** @type {Response} */
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { accept: 'application/json', ...headers },
      signal: controller.signal,
    });
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    throw new NetworkError({
      url: safeUrl,
      reason: aborted ? `timed out after ${timeoutMs}ms` : describe(error),
      cause: error,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const bodySnippet = await readSnippet(response);
    throw new HttpError({
      status: response.status,
      url: safeUrl,
      bodySnippet,
      detail: extractApiMessage(bodySnippet),
      retryAfterMs: parseRetryAfter(response.headers, now),
    });
  }

  let text;
  try {
    text = await response.text();
  } catch (error) {
    throw new NetworkError({
      url: safeUrl,
      reason: `body could not be read: ${describe(error)}`,
      cause: error,
    });
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new ParseError({
      url: safeUrl,
      reason: `expected JSON, got ${text.slice(0, 60).trim() || 'an empty body'}`,
    });
  }
}

/**
 * Read at most a snippet of a response body, swallowing any failure.
 *
 * @param {Response} response - the failing response
 * @returns {Promise<string>} a short prefix of the body
 */
async function readSnippet(response) {
  try {
    const text = await response.text();
    return text.slice(0, BODY_SNIPPET_LENGTH);
  } catch {
    return '';
  }
}

/**
 * Pull the API's own error message out of a JSON error body.
 *
 * Greenhouse answers `{"status":404,"error":"Job not found"}`, Lever
 * `{"ok":false,"error":"Document not found"}` and Adzuna
 * `{"exception":"...","display":"..."}`. All three were captured from the live
 * APIs; the fixtures in tests/fixtures are those exact bodies.
 *
 * @param {string} bodySnippet - the start of the response body
 * @returns {string} the message, or an empty string
 */
function extractApiMessage(bodySnippet) {
  try {
    const parsed = JSON.parse(bodySnippet);
    if (parsed !== null && typeof parsed === 'object') {
      for (const key of ['display', 'error', 'message', 'exception']) {
        const value = /** @type {Record<string, unknown>} */ (parsed)[key];
        if (typeof value === 'string' && value !== '') {
          return value;
        }
      }
    }
  } catch {
    /* not JSON, or truncated mid-object: nothing to extract */
  }
  return '';
}

/**
 * @param {unknown} error - any thrown value
 * @returns {string} a short description
 */
function describe(error) {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

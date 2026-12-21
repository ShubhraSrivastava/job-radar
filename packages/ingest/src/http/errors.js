// @ts-check

/**
 * An HTTP response the client could not accept.
 *
 * Carries the status and a short snippet of the body, never the whole thing:
 * a Greenhouse board with descriptions is megabytes, and a failing response
 * body goes to CloudWatch where size costs money.
 */
export class HttpError extends Error {
  /**
   * @param {object} input - error details
   * @param {number} input.status - HTTP status code
   * @param {string} input.url - the URL that was requested, with secrets removed
   * @param {string} [input.bodySnippet] - a short prefix of the response body
   * @param {string} [input.detail] - the API's own error message, when it gave one
   * @param {number | null} [input.retryAfterMs] - the server's own `Retry-After`, in ms
   */
  constructor({ status, url, bodySnippet = '', detail = '', retryAfterMs = null }) {
    super(`HTTP ${status} from ${url}${detail ? `: ${detail}` : ''}`);
    this.name = 'HttpError';
    this.status = status;
    this.url = url;
    this.bodySnippet = bodySnippet;
    this.detail = detail;
    /**
     * How long the server asked us to wait, when it said so. The retry loop
     * honours it in place of its own backoff.
     *
     * @type {number | null}
     */
    this.retryAfterMs = retryAfterMs;
  }
}

/** A request that never produced a response: timeout, DNS failure, reset. */
export class NetworkError extends Error {
  /**
   * @param {object} input - error details
   * @param {string} input.url - the URL that was requested, with secrets removed
   * @param {string} input.reason - what went wrong
   * @param {unknown} [input.cause] - the underlying error
   */
  constructor({ url, reason, cause }) {
    super(`request to ${url} failed: ${reason}`);
    this.name = 'NetworkError';
    this.url = url;
    this.reason = reason;
    this.cause = cause;
  }
}

/** A response that was not the JSON the caller expected. */
export class ParseError extends Error {
  /**
   * @param {object} input - error details
   * @param {string} input.url - the URL that was requested, with secrets removed
   * @param {string} input.reason - what went wrong
   */
  constructor({ url, reason }) {
    super(`response from ${url} could not be parsed: ${reason}`);
    this.name = 'ParseError';
    this.url = url;
    this.reason = reason;
  }
}

/**
 * Whether an error is worth retrying.
 *
 * Retried: network failures and timeouts, 429, and 5xx. Not retried: any other
 * 4xx, because a bad board token or a wrong parameter will fail identically
 * every time and retrying only multiplies the rate-limit damage.
 *
 * Note 410. Adzuna returns it for "Authorisation failed" rather than the usual
 * "this resource is gone", so a 410 is a credentials problem to surface, not a
 * resource to retry — the outcome is the same (no retry) but the operator needs
 * a different message, which the adapter supplies.
 *
 * @param {unknown} error - the error thrown by a request
 * @returns {boolean} true when retrying could plausibly succeed
 */
export function isRetryable(error) {
  if (error instanceof NetworkError) {
    return true;
  }
  if (error instanceof HttpError) {
    return error.status === 429 || error.status >= 500;
  }
  return false;
}

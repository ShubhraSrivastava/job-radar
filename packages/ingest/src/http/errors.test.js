// @ts-check

import { describe, expect, it } from 'vitest';

import { HttpError, NetworkError, ParseError, isRetryable } from './errors.js';

describe('HttpError', () => {
  it('puts the status, the URL and the API message in the message', () => {
    const error = new HttpError({
      status: 410,
      url: 'https://api.adzuna.com/v1/api/jobs/in/search/1?app_key=REDACTED',
      detail: 'Authorisation failed',
    });
    expect(error.message).toBe(
      'HTTP 410 from https://api.adzuna.com/v1/api/jobs/in/search/1?app_key=REDACTED: Authorisation failed',
    );
    expect(error.status).toBe(410);
    expect(error.name).toBe('HttpError');
  });

  it('omits the colon when the API said nothing', () => {
    expect(new HttpError({ status: 500, url: 'https://example.test/x' }).message).toBe(
      'HTTP 500 from https://example.test/x',
    );
  });

  it('defaults retryAfterMs to null', () => {
    expect(new HttpError({ status: 429, url: 'https://example.test/x' }).retryAfterMs).toBeNull();
  });

  it('carries Retry-After when the server sent one', () => {
    expect(
      new HttpError({ status: 429, url: 'https://example.test/x', retryAfterMs: 2000 })
        .retryAfterMs,
    ).toBe(2000);
  });

  it('is an Error, so an uncaught one still reports usefully', () => {
    expect(new HttpError({ status: 500, url: 'https://example.test/x' })).toBeInstanceOf(Error);
  });
});

describe('NetworkError', () => {
  it('names the URL and the reason, and keeps the cause', () => {
    const cause = new Error('socket hang up');
    const error = new NetworkError({ url: 'https://example.test/x', reason: 'timeout', cause });
    expect(error.message).toBe('request to https://example.test/x failed: timeout');
    expect(error.cause).toBe(cause);
  });
});

describe('ParseError', () => {
  it('names the URL and the reason', () => {
    expect(new ParseError({ url: 'https://example.test/x', reason: 'not JSON' }).message).toBe(
      'response from https://example.test/x could not be parsed: not JSON',
    );
  });
});

describe('isRetryable', () => {
  it('retries network failures', () => {
    expect(isRetryable(new NetworkError({ url: 'u', reason: 'timeout' }))).toBe(true);
  });

  it('retries 429 and 5xx', () => {
    for (const status of [429, 500, 502, 503, 504]) {
      expect(isRetryable(new HttpError({ status, url: 'u' })), `status ${status}`).toBe(true);
    }
  });

  it('does not retry other 4xx, because the request itself is wrong', () => {
    for (const status of [400, 401, 403, 404, 410, 422]) {
      expect(isRetryable(new HttpError({ status, url: 'u' })), `status ${status}`).toBe(false);
    }
  });

  it('does not retry a parse failure: the same bytes will not parse next time', () => {
    expect(isRetryable(new ParseError({ url: 'u', reason: 'not JSON' }))).toBe(false);
  });

  it('does not retry anything it does not recognise', () => {
    expect(isRetryable(new Error('boom'))).toBe(false);
    expect(isRetryable(undefined)).toBe(false);
  });
});

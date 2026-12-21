// @ts-check

import { describe, expect, it, vi } from 'vitest';

import { HttpError, NetworkError, ParseError } from './errors.js';
import { backoffDelay, fetchJson, parseRetryAfter, redactUrl } from './fetch-json.js';

/**
 * A stand-in for a real `fetch` response.
 *
 * @param {object} input - response parts
 * @param {number} [input.status] - HTTP status
 * @param {string} [input.body] - the response body
 * @param {Record<string, string>} [input.headers] - response headers
 * @returns {Response} the response
 */
function response({ status = 200, body = '{}', headers = {} } = {}) {
  return new Response(body, { status, headers });
}

/**
 * Dependencies that never touch the network or the clock.
 *
 * @param {object} [overrides] - what to replace
 * @returns {import('./fetch-json.js').FetchDeps & { sleeps: number[] }} the deps
 */
function deps(overrides = {}) {
  /** @type {number[]} */
  const sleeps = [];
  return {
    sleeps,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: () => Date.parse('2026-12-20T10:00:00Z'),
    random: () => 0.5,
    ...overrides,
  };
}

describe('redactUrl', () => {
  it('replaces Adzuna credentials, which travel as query parameters', () => {
    expect(
      redactUrl(
        'https://api.adzuna.com/v1/api/jobs/in/search/1?app_id=abc123&app_key=s3cret&what=react',
      ),
    ).toBe(
      'https://api.adzuna.com/v1/api/jobs/in/search/1?app_id=REDACTED&app_key=REDACTED&what=react',
    );
  });

  it.each(['key', 'api_key', 'apikey', 'token', 'access_token'])('replaces %s as well', (param) => {
    expect(redactUrl(`https://example.test/x?${param}=s3cret`)).toBe(
      `https://example.test/x?${param}=REDACTED`,
    );
  });

  it('leaves harmless parameters alone', () => {
    expect(redactUrl('https://example.test/x?what=react&where=Pune')).toBe(
      'https://example.test/x?what=react&where=Pune',
    );
  });

  it('never returns an unredacted string for an unparseable URL', () => {
    expect(redactUrl('http://[:::')).toBe('[unparseable url]');
  });
});

describe('backoffDelay', () => {
  it('grows exponentially from the base delay', () => {
    const full = { random: () => 1 };
    expect(backoffDelay(1, { baseMs: 500, ...full })).toBe(500);
    expect(backoffDelay(2, { baseMs: 500, ...full })).toBe(1000);
    expect(backoffDelay(3, { baseMs: 500, ...full })).toBe(2000);
  });

  it('applies full jitter, so parallel workers do not retry in lockstep', () => {
    expect(backoffDelay(3, { baseMs: 500, random: () => 0 })).toBe(0);
    expect(backoffDelay(3, { baseMs: 500, random: () => 0.25 })).toBe(500);
    expect(backoffDelay(3, { baseMs: 500, random: () => 1 })).toBe(2000);
  });

  it('caps the computed delay so a Lambda cannot wait minutes', () => {
    expect(backoffDelay(20, { baseMs: 500, random: () => 1 })).toBe(20_000);
  });

  it("honours the server's Retry-After over its own arithmetic", () => {
    expect(backoffDelay(1, { baseMs: 500, retryAfterMs: 3000, random: () => 1 })).toBe(3000);
  });

  it('caps Retry-After too', () => {
    expect(backoffDelay(1, { retryAfterMs: 600_000 })).toBe(20_000);
  });

  it('ignores a non-positive Retry-After and computes its own', () => {
    expect(backoffDelay(1, { baseMs: 500, retryAfterMs: 0, random: () => 1 })).toBe(500);
  });
});

describe('parseRetryAfter', () => {
  const now = () => Date.parse('2026-12-20T10:00:00Z');

  it('reads a delay in seconds', () => {
    expect(parseRetryAfter(new Headers({ 'retry-after': '30' }), now)).toBe(30_000);
  });

  it('reads an HTTP date as the remaining time', () => {
    expect(
      parseRetryAfter(new Headers({ 'retry-after': 'Sun, 20 Dec 2026 10:00:45 GMT' }), now),
    ).toBe(45_000);
  });

  it('returns null for a date in the past', () => {
    expect(
      parseRetryAfter(new Headers({ 'retry-after': 'Sun, 20 Dec 2026 09:59:00 GMT' }), now),
    ).toBeNull();
  });

  it('returns null when the header is absent, empty or nonsense', () => {
    expect(parseRetryAfter(new Headers(), now)).toBeNull();
    expect(parseRetryAfter(new Headers({ 'retry-after': '   ' }), now)).toBeNull();
    expect(parseRetryAfter(new Headers({ 'retry-after': 'soon' }), now)).toBeNull();
  });

  it('returns null for a negative delay', () => {
    expect(parseRetryAfter(new Headers({ 'retry-after': '-5' }), now)).toBeNull();
  });
});

describe('fetchJson', () => {
  it('returns the parsed body on success', async () => {
    const fetchImpl = vi.fn(async () => response({ body: '{"jobs":[{"id":1}]}' }));
    await expect(
      fetchJson('https://example.test/jobs', {}, deps({ fetch: fetchImpl })),
    ).resolves.toEqual({ jobs: [{ id: 1 }] });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('waits its turn at the rate limiter before every attempt', async () => {
    /** @type {string[]} */
    const order = [];
    const fetchImpl = vi.fn(async () => {
      order.push('fetch');
      return response({ status: 503 });
    });
    const waitTurn = vi.fn(async () => {
      order.push('wait');
    });

    await expect(
      fetchJson('https://example.test/x', { maxRetries: 1 }, deps({ fetch: fetchImpl, waitTurn })),
    ).rejects.toBeInstanceOf(HttpError);

    expect(order).toEqual(['wait', 'fetch', 'wait', 'fetch']);
  });

  it('retries a 503 and succeeds on a later attempt', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response({ status: 503 }))
      .mockResolvedValueOnce(response({ status: 503 }))
      .mockResolvedValueOnce(response({ body: '{"ok":true}' }));
    const d = deps({ fetch: fetchImpl });

    await expect(fetchJson('https://example.test/x', {}, d)).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(d.sleeps).toEqual([250, 500]);
  });

  it('obeys Retry-After on a 429', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response({ status: 429, headers: { 'retry-after': '2' } }))
      .mockResolvedValueOnce(response({ body: '[]' }));
    const d = deps({ fetch: fetchImpl });

    await expect(fetchJson('https://example.test/x', {}, d)).resolves.toEqual([]);
    expect(d.sleeps).toEqual([2000]);
  });

  it('gives up after maxRetries and throws the last error', async () => {
    const fetchImpl = vi.fn(async () => response({ status: 500, body: '{"error":"boom"}' }));
    await expect(
      fetchJson('https://example.test/x', { maxRetries: 2 }, deps({ fetch: fetchImpl })),
    ).rejects.toMatchObject({ name: 'HttpError', status: 500, detail: 'boom' });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('does not retry a 404: the same request will fail the same way', async () => {
    const fetchImpl = vi.fn(async () =>
      response({ status: 404, body: '{"status":404,"error":"Job not found"}' }),
    );
    await expect(
      fetchJson('https://example.test/x', {}, deps({ fetch: fetchImpl })),
    ).rejects.toMatchObject({ status: 404, detail: 'Job not found' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("surfaces Adzuna's 410 with its own message rather than retrying it", async () => {
    const fetchImpl = vi.fn(async () =>
      response({ status: 410, body: '{"display":"Authorisation failed","exception":"AUTH_FAIL"}' }),
    );
    await expect(
      fetchJson(
        'https://api.adzuna.com/v1/api/jobs/in/search/1?app_key=s3cret',
        {},
        deps({ fetch: fetchImpl }),
      ),
    ).rejects.toMatchObject({ status: 410, detail: 'Authorisation failed' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('keeps credentials out of the error message', async () => {
    const fetchImpl = vi.fn(async () => response({ status: 500 }));
    await expect(
      fetchJson(
        'https://api.adzuna.com/v1/api/jobs/in/search/1?app_id=abc&app_key=s3cret',
        { maxRetries: 0 },
        deps({ fetch: fetchImpl }),
      ),
    ).rejects.toThrow(/app_key=REDACTED/);
  });

  it('keeps credentials out of the retry log', async () => {
    /** @type {Record<string, unknown>[]} */
    const events = [];
    const fetchImpl = vi.fn(async () => response({ status: 503 }));
    await expect(
      fetchJson(
        'https://api.adzuna.com/v1/api/jobs/in/search/1?app_key=s3cret',
        { maxRetries: 1 },
        deps({
          fetch: fetchImpl,
          logger: { warn: (/** @type {Record<string, unknown>} */ event) => events.push(event) },
        }),
      ),
    ).rejects.toBeInstanceOf(HttpError);

    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain('s3cret');
    expect(events[0]).toMatchObject({ event: 'http.retry', attempt: 1 });
  });

  it('truncates the body snippet, because failing bodies go to CloudWatch', async () => {
    const fetchImpl = vi.fn(async () => response({ status: 500, body: 'x'.repeat(5000) }));
    try {
      await fetchJson('https://example.test/x', { maxRetries: 0 }, deps({ fetch: fetchImpl }));
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect(/** @type {HttpError} */ (error).bodySnippet.length).toBeLessThanOrEqual(300);
    }
  });

  it('turns a transport failure into a retryable NetworkError', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(
      fetchJson('https://example.test/x', { maxRetries: 1 }, deps({ fetch: fetchImpl })),
    ).rejects.toBeInstanceOf(NetworkError);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('aborts an attempt that outlives the timeout', async () => {
    const fetchImpl = vi.fn(
      (url, init) =>
        new Promise((resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }),
    );
    await expect(
      fetchJson(
        'https://example.test/slow',
        { timeoutMs: 5, maxRetries: 0 },
        deps({
          fetch: /** @type {typeof globalThis.fetch} */ (/** @type {unknown} */ (fetchImpl)),
        }),
      ),
    ).rejects.toMatchObject({ name: 'NetworkError' });
  });

  it('reports a non-JSON body as a ParseError, and does not retry it', async () => {
    const fetchImpl = vi.fn(async () => response({ body: '<html>maintenance</html>' }));
    await expect(
      fetchJson('https://example.test/x', {}, deps({ fetch: fetchImpl })),
    ).rejects.toBeInstanceOf(ParseError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('sends the headers it was given', async () => {
    /** @type {RequestInit | undefined} */
    let seen;
    const fetchImpl = vi.fn(
      /**
       * @param {string | URL | Request} _url - ignored
       * @param {RequestInit} [init] - what the client sent
       * @returns {Promise<Response>} an empty JSON body
       */
      async (_url, init) => {
        seen = init;
        return response({ body: '{}' });
      },
    );

    await fetchJson(
      'https://example.test/x',
      { headers: { accept: 'application/json' } },
      deps({ fetch: fetchImpl }),
    );

    expect(seen?.headers).toMatchObject({ accept: 'application/json' });
  });
});

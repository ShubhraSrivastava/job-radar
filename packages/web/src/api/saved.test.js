// @ts-check

import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { EMPTY_BODY_HASH, clearSaved, listSaved, payloadHash, setSaved } from './saved.js';

/**
 * A fetch that records what it was asked and answers with a fixed response.
 *
 * @param {{ status?: number, body?: unknown, contentType?: string | null }} [reply] - the answer
 * @returns {{ fetch: typeof globalThis.fetch, calls: { url: string, init: RequestInit }[] }} the stub
 */
function stubFetch({ status = 200, body = {}, contentType = 'application/json' } = {}) {
  /** @type {{ url: string, init: RequestInit }[]} */
  const calls = [];

  const fetch = /** @type {typeof globalThis.fetch} */ (
    /** @type {unknown} */ (
      async (/** @type {string} */ url, /** @type {RequestInit} */ init = {}) => {
        calls.push({ url, init });
        return {
          ok: status >= 200 && status < 300,
          status,
          headers: new Headers(contentType === null ? {} : { 'content-type': contentType }),
          json: async () => body,
        };
      }
    )
  );

  return { fetch, calls };
}

/**
 * @param {{ url: string, init: RequestInit }} call - a recorded call
 * @returns {Record<string, string>} its headers, lowercased
 */
function headersOf(call) {
  return /** @type {Record<string, string>} */ (call.init.headers ?? {});
}

const state = {
  postingId: 'greenhouse:8258587',
  status: /** @type {const} */ ('applied'),
  note: null,
  updatedAt: '2026-12-20T10:00:00.000Z',
};

describe('payloadHash', () => {
  it('matches Node for a JSON body', async () => {
    const body = JSON.stringify({ status: 'applied', note: null });
    const expected = createHash('sha256').update(body, 'utf8').digest('hex');

    expect(await payloadHash(body)).toBe(expected);
  });

  it('matches Node for non-ASCII text, which is where a byte-length bug would show', async () => {
    // A note could easily hold a rupee sign or a name in Devanagari; hashing the
    // UTF-16 code units rather than the UTF-8 bytes would pass every ASCII test
    // and fail only on these.
    const body = JSON.stringify({ status: 'saved', note: 'Bengaluru • ₹25,00,000 • शुभ्रा' });
    const expected = createHash('sha256').update(body, 'utf8').digest('hex');

    expect(await payloadHash(body)).toBe(expected);
  });

  it('returns the known empty-string digest without hashing', async () => {
    expect(await payloadHash('')).toBe(EMPTY_BODY_HASH);
    expect(EMPTY_BODY_HASH).toBe(createHash('sha256').update('').digest('hex'));
  });

  it('pads a byte that is less than 0x10', async () => {
    // toString(16) gives "f" for 15, not "0f". Getting this wrong shortens the
    // hash and the authorizer rejects it.
    for (const candidate of ['a', 'b', 'c', 'd', 'e']) {
      const hash = await payloadHash(candidate);
      expect(hash).toHaveLength(64);
      expect(hash).toBe(createHash('sha256').update(candidate).digest('hex'));
    }
  });
});

describe('setSaved', () => {
  it('sends the hash of exactly the body it sends', async () => {
    const { fetch, calls } = stubFetch({ body: state });
    await setSaved({ postingId: 'greenhouse:8258587', status: 'applied' }, { fetch });

    const call = /** @type {{ url: string, init: RequestInit }} */ (calls[0]);
    const sent = String(call.init.body);

    // The point of the test: the header must describe the body actually sent,
    // not a re-serialisation of the same object, which can differ in key order.
    expect(headersOf(call)['x-amz-content-sha256']).toBe(
      createHash('sha256').update(sent, 'utf8').digest('hex'),
    );
  });

  it('PUTs to the posting under /api, percent-encoding the colon', async () => {
    const { fetch, calls } = stubFetch({ body: state });
    await setSaved({ postingId: 'greenhouse:8258587', status: 'applied' }, { fetch });

    expect(calls[0]?.url).toBe('/api/saved/greenhouse%3A8258587');
    expect(calls[0]?.init.method).toBe('PUT');
  });

  it('returns the stored state', async () => {
    const { fetch } = stubFetch({ body: state });
    expect(
      await setSaved({ postingId: 'greenhouse:8258587', status: 'applied' }, { fetch }),
    ).toEqual(state);
  });

  it('sends a note when given one', async () => {
    const { fetch, calls } = stubFetch({ body: { ...state, note: 'referral via Asha' } });
    await setSaved(
      { postingId: 'greenhouse:8258587', status: 'applied', note: 'referral via Asha' },
      { fetch },
    );

    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      status: 'applied',
      note: 'referral via Asha',
    });
  });

  it('refuses a body that is not a saved state', async () => {
    const { fetch } = stubFetch({ body: { status: 'applied' } });
    await expect(
      setSaved({ postingId: 'greenhouse:1', status: 'applied' }, { fetch }),
    ).rejects.toThrow(/unrecognised body/);
  });

  it('throws on a rejected write rather than reporting success', async () => {
    // 403 is what the function URL's authorizer returns when the payload hash is
    // missing or wrong, so this is the shape of the bug this header prevents.
    const { fetch } = stubFetch({ status: 403, body: {} });
    await expect(
      setSaved({ postingId: 'greenhouse:1', status: 'applied' }, { fetch }),
    ).rejects.toThrow(/returned 403/);
  });

  it('throws when HTML arrives in place of JSON', async () => {
    // What the distribution's old error rewrite did to every API 403 and 404.
    const { fetch } = stubFetch({ contentType: 'text/html', body: {} });
    await expect(
      setSaved({ postingId: 'greenhouse:1', status: 'applied' }, { fetch }),
    ).rejects.toThrow(/not JSON/);
  });
});

describe('clearSaved', () => {
  it('DELETEs with the empty-body hash', async () => {
    const { fetch, calls } = stubFetch({ status: 204 });
    await clearSaved('greenhouse:8258587', { fetch });

    const call = /** @type {{ url: string, init: RequestInit }} */ (calls[0]);
    expect(call.init.method).toBe('DELETE');
    expect(headersOf(call)['x-amz-content-sha256']).toBe(EMPTY_BODY_HASH);
  });

  it('does not read a 204 as JSON', async () => {
    // A 204 carries no content type, so running it through the JSON check would
    // throw on a request that in fact succeeded.
    const { fetch } = stubFetch({ status: 204, contentType: null });
    await expect(clearSaved('greenhouse:8258587', { fetch })).resolves.toBeUndefined();
  });

  it('throws when the delete is refused', async () => {
    const { fetch } = stubFetch({ status: 403 });
    await expect(clearSaved('greenhouse:1', { fetch })).rejects.toThrow(/returned 403/);
  });
});

describe('listSaved', () => {
  it('reads the saved list', async () => {
    const { fetch, calls } = stubFetch({ body: { saved: [state] } });
    expect(await listSaved({ fetch })).toEqual([state]);
    expect(calls[0]?.url).toBe('/api/saved');
  });

  it('accepts an empty list', async () => {
    const { fetch } = stubFetch({ body: { saved: [] } });
    expect(await listSaved({ fetch })).toEqual([]);
  });

  it('sends no payload hash, since a GET has no body', async () => {
    const { fetch, calls } = stubFetch({ body: { saved: [] } });
    await listSaved({ fetch });

    expect(
      headersOf(/** @type {{ url: string, init: RequestInit }} */ (calls[0])),
    ).not.toHaveProperty('x-amz-content-sha256');
  });

  it('refuses a body with no saved array', async () => {
    const { fetch } = stubFetch({ body: { postings: [] } });
    await expect(listSaved({ fetch })).rejects.toThrow(/unrecognised body/);
  });

  it('refuses a list holding something that is not a saved state', async () => {
    const { fetch } = stubFetch({ body: { saved: [{ postingId: 'greenhouse:1' }] } });
    await expect(listSaved({ fetch })).rejects.toThrow(/unrecognised saved state/);
  });

  it('refuses the dashboard HTML', async () => {
    const { fetch } = stubFetch({ contentType: 'text/html', body: {} });
    await expect(listSaved({ fetch })).rejects.toThrow(/not JSON/);
  });
});

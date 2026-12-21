// @ts-check

import { postingsDocumentSchema } from '@job-radar/core';
import { describe, expect, it } from 'vitest';

import { documentBase, loadDocument, loadMeta, loadPostings, loadTrends } from './documents.js';
import { posting, trends } from './helpers.test-support.js';

/**
 * @param {{ status?: number, body?: unknown, json?: boolean, throws?: boolean }} reply - the answer
 * @returns {{ fetch: typeof globalThis.fetch, urls: string[] }} the stub
 */
function stubFetch({ status = 200, body = {}, json = true, throws = false }) {
  /** @type {string[]} */
  const urls = [];
  const fetch = /** @type {typeof globalThis.fetch} */ (
    /** @type {unknown} */ (
      async (/** @type {string} */ url) => {
        urls.push(url);
        if (throws) {
          throw new TypeError('Failed to fetch');
        }
        return {
          ok: status >= 200 && status < 300,
          status,
          json: async () => {
            if (!json) {
              throw new SyntaxError('Unexpected token <');
            }
            return body;
          },
        };
      }
    )
  );
  return { fetch, urls };
}

const postingsDocument = {
  contractVersion: 1,
  generatedAt: '2026-12-20T10:00:00.000Z',
  count: 1,
  postings: [posting()],
};

describe('documentBase', () => {
  it('reads from data/ in production, where the publisher writes', () => {
    expect(documentBase(false)).toBe('/data/');
  });

  it('reads from sample/ in development, where the local runner writes', () => {
    expect(documentBase(true)).toBe('/sample/');
  });
});

describe('loadDocument', () => {
  it('returns a valid document', async () => {
    const { fetch } = stubFetch({ body: postingsDocument });
    const result = await loadDocument(postingsDocumentSchema, 'postings.json', {
      fetch,
      base: '/data/',
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.data.postings).toHaveLength(1);
  });

  it('asks for the file under the given base', async () => {
    const { fetch, urls } = stubFetch({ body: postingsDocument });
    await loadPostings({ fetch, base: '/sample/' });
    expect(urls).toEqual(['/sample/postings.json']);
  });

  it('treats 403 as not published yet, because that is what S3 behind OAC says', async () => {
    // The bucket policy grants GetObject without ListBucket, so a key that is
    // not there is AccessDenied rather than NoSuchKey.
    const { fetch } = stubFetch({ status: 403 });
    const result = await loadDocument(postingsDocumentSchema, 'postings.json', { fetch });

    expect(result).toMatchObject({ ok: false, missing: true });
  });

  it('treats 404 the same way', async () => {
    const { fetch } = stubFetch({ status: 404 });
    expect(await loadDocument(postingsDocumentSchema, 'postings.json', { fetch })).toMatchObject({
      missing: true,
    });
  });

  it('distinguishes a server error from a missing file', async () => {
    const { fetch } = stubFetch({ status: 500 });
    const result = await loadDocument(postingsDocumentSchema, 'postings.json', { fetch });

    expect(result).toMatchObject({ ok: false, missing: false });
    expect(result.ok === false && result.reason).toMatch(/500/);
  });

  it('reports a network failure rather than throwing', async () => {
    const { fetch } = stubFetch({ throws: true });
    const result = await loadDocument(postingsDocumentSchema, 'postings.json', { fetch });

    expect(result).toMatchObject({ ok: false, missing: false });
    expect(result.ok === false && result.reason).toMatch(/could not reach/);
  });

  it('reports HTML where JSON was expected', async () => {
    const { fetch } = stubFetch({ json: false });
    const result = await loadDocument(postingsDocumentSchema, 'postings.json', { fetch });

    expect(result.ok === false && result.reason).toMatch(/not JSON/);
  });

  it('refuses a document that does not match its schema', async () => {
    const { fetch } = stubFetch({ body: { contractVersion: 1, postings: 'lots' } });
    expect((await loadDocument(postingsDocumentSchema, 'postings.json', { fetch })).ok).toBe(false);
  });

  it('refuses a contract version this build does not understand', async () => {
    // The whole reason DATA_CONTRACT_VERSION exists: a document whose shape
    // still parses but whose meaning has changed.
    const { fetch } = stubFetch({ body: { ...postingsDocument, contractVersion: 99 } });
    const result = await loadDocument(postingsDocumentSchema, 'postings.json', { fetch });

    expect(result.ok).toBe(false);
  });
});

describe('the three loaders', () => {
  it('loads trends', async () => {
    const { fetch, urls } = stubFetch({ body: trends([{ skill: 'React', total: 3 }]) });
    expect((await loadTrends({ fetch, base: '/data/' })).ok).toBe(true);
    expect(urls).toEqual(['/data/trends.json']);
  });

  it('loads meta', async () => {
    const { fetch, urls } = stubFetch({
      body: {
        contractVersion: 1,
        generatedAt: '2026-12-20T10:00:00.000Z',
        sources: [{ source: 'adzuna', lastSuccessAt: null, lastRunCount: 0, status: 'failed' }],
      },
    });
    expect((await loadMeta({ fetch, base: '/data/' })).ok).toBe(true);
    expect(urls).toEqual(['/data/meta.json']);
  });
});

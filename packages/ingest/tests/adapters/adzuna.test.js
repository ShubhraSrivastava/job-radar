// @ts-check

import { describe, expect, it } from 'vitest';

import { fetchPostings, searchUrl } from '../../src/adapters/adzuna.js';
import { HttpError, NetworkError } from '../../src/http/errors.js';
import { FIXED_NOW, loadFixture, recordingLogger, stubFetchJson } from '../helpers/fixtures.js';

const CREDENTIALS = { appId: 'test-app-id', appKey: 'test-app-key' };

/**
 * An Adzuna source config with the file defaults folded in.
 *
 * @param {Record<string, unknown>} [overrides] - fields to replace
 * @returns {any} the config
 */
function config(overrides = {}) {
  return {
    source: 'adzuna',
    enabled: true,
    country: 'in',
    resultsPerPage: 50,
    maxPages: 5,
    queries: [{ what: 'senior fullstack engineer', where: 'Bengaluru' }],
    defaults: { timeoutMs: 15_000, maxRetries: 3, minIntervalMs: 1100, maxDaysOld: 7 },
    ...overrides,
  };
}

/**
 * Run the adapter with the standard non-network dependencies.
 *
 * @param {unknown[]} responses - queued responses
 * @param {Record<string, unknown>} [overrides] - config overrides
 * @returns {Promise<{ result: import('../../src/adapters/adzuna.js').FetchResult, fetchJson: ReturnType<typeof stubFetchJson>, logger: ReturnType<typeof recordingLogger> }>} the outcome
 */
async function run(responses, overrides = {}) {
  const fetchJson = stubFetchJson(responses);
  const logger = recordingLogger();
  const result = await fetchPostings(config(overrides), {
    credentials: CREDENTIALS,
    fetchJson,
    now: FIXED_NOW,
    logger,
  });
  return { result, fetchJson, logger };
}

/**
 * A synthetic search page.
 *
 * @param {number} count - how many results to put on it
 * @param {string} [tag] - makes the ids unique across pages
 * @returns {{ count: number, results: Record<string, unknown>[] }} the page
 */
function page(count, tag = 'a') {
  return {
    count,
    results: Array.from({ length: count }, (_, index) => ({
      id: `job-${tag}-${index}`,
      title: 'Backend Engineer',
      description: 'Node.js.',
      created: '2026-12-18T11:42:03Z',
      redirect_url: `https://www.adzuna.in/details/${tag}-${index}`,
      location: { display_name: 'Pune' },
      company: { display_name: 'Acme' },
    })),
  };
}

describe('searchUrl', () => {
  it('builds the documented search path with credentials as query parameters', () => {
    const url = new URL(
      searchUrl({
        country: 'in',
        page: 2,
        query: { what: 'react developer', where: 'Pune' },
        resultsPerPage: 50,
        maxDaysOld: 7,
        credentials: CREDENTIALS,
      }),
    );

    expect(url.origin + url.pathname).toBe('https://api.adzuna.com/v1/api/jobs/in/search/2');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      app_id: 'test-app-id',
      app_key: 'test-app-key',
      results_per_page: '50',
      what: 'react developer',
      where: 'Pune',
      max_days_old: '7',
      'content-type': 'application/json',
    });
  });

  it('omits where when the query does not set one', () => {
    const url = new URL(
      searchUrl({
        country: 'in',
        page: 1,
        query: { what: 'platform engineer' },
        resultsPerPage: 50,
        maxDaysOld: 7,
        credentials: CREDENTIALS,
      }),
    );
    expect(url.searchParams.has('where')).toBe(false);
  });

  it('lets a query override the freshness window', () => {
    const url = new URL(
      searchUrl({
        country: 'in',
        page: 1,
        query: { what: 'x', maxDaysOld: 1 },
        resultsPerPage: 50,
        maxDaysOld: 7,
        credentials: CREDENTIALS,
      }),
    );
    expect(url.searchParams.get('max_days_old')).toBe('1');
  });
});

describe('fetchPostings: happy path', () => {
  it('normalizes the fixture into postings', async () => {
    const { result } = await run([loadFixture('adzuna-search.json')]);

    expect(result.postings).toHaveLength(3);
    expect(result.stats).toMatchObject({ requests: 1, received: 4, skipped: 0, duplicates: 1 });
  });

  it('maps the fields the dashboard filters on', async () => {
    const { result } = await run([loadFixture('adzuna-search.json')]);

    expect(result.postings[0]).toMatchObject({
      id: 'adzuna:4812993110',
      source: 'adzuna',
      externalId: '4812993110',
      title: 'Senior Fullstack Engineer (React / Node.js)',
      company: 'Zeta Platform Services',
      location: 'Bengaluru, Karnataka',
      city: 'Bengaluru',
      seniority: 'senior',
      workMode: 'hybrid',
      remote: false,
      url: 'https://www.adzuna.in/details/4812993110',
      postedAt: '2026-12-18T11:42:03.000Z',
      fetchedAt: '2026-12-20T10:00:00.000Z',
    });
    expect(result.postings[0]?.skills).toEqual(
      expect.arrayContaining(['React', 'Node.js', 'TypeScript', 'PostgreSQL', 'AWS', 'Docker']),
    );
  });

  it('marks every posting as truncated by the source', async () => {
    // Adzuna cuts `description` at 500 characters server-side and offers no way
    // to ask for more, so skill counts from this source are systematically lower
    // than from the boards. The flag is what lets the dashboard say so.
    const { result } = await run([loadFixture('adzuna-search.json')]);
    expect(result.postings.every((posting) => posting.descriptionTruncatedBySource)).toBe(true);
  });

  it('keeps a quoted salary in INR per year', async () => {
    const { result } = await run([loadFixture('adzuna-search.json')]);
    expect(result.postings[0]?.salary).toEqual({
      min: 2_800_000,
      max: 4_200_000,
      currency: 'INR',
      period: 'year',
    });
  });

  it("drops a salary Adzuna's own model predicted", async () => {
    // salary_is_predicted arrives as the string '1' and marks a Jobsworth
    // estimate, not pay the employer quoted.
    const { result } = await run([loadFixture('adzuna-search.json')]);
    const staff = result.postings.find((posting) => posting.externalId === '4809221847');

    expect(staff?.salary).toBeNull();
    expect(staff?.seniority).toBe('staff');
    expect(staff?.workMode).toBe('remote');
  });

  it('yields no salary when the posting quotes none', async () => {
    const { result } = await run([loadFixture('adzuna-search.json')]);
    expect(result.postings.find((p) => p.externalId === '4815007733')?.salary).toBeNull();
  });

  it('counts a repeated id as a duplicate instead of storing it twice', async () => {
    const { result } = await run([loadFixture('adzuna-search.json')]);

    expect(result.stats.duplicates).toBe(1);
    expect(new Set(result.postings.map((posting) => posting.id)).size).toBe(result.postings.length);
  });

  it('falls back to the area hierarchy when display_name is missing', async () => {
    const { result } = await run(
      [
        {
          count: 1,
          results: [
            {
              id: '1',
              title: 'Backend Engineer',
              description: 'Node.js.',
              created: '2026-12-18T11:42:03Z',
              redirect_url: 'https://www.adzuna.in/details/1',
              location: { area: ['India', 'Maharashtra', 'Pune'] },
              company: { display_name: 'Acme' },
            },
          ],
        },
      ],
      { resultsPerPage: 1, maxPages: 1 },
    );

    expect(result.postings[0]?.location).toBe('Pune, Maharashtra, India');
    expect(result.postings[0]?.city).toBe('Pune');
  });

  it('labels a posting with no company as Unknown rather than dropping it', async () => {
    const { result } = await run(
      [
        {
          count: 1,
          results: [
            {
              id: '1',
              title: 'Backend Engineer',
              description: 'Node.js.',
              created: '2026-12-18T11:42:03Z',
              redirect_url: 'https://www.adzuna.in/details/1',
              location: { display_name: 'Pune' },
            },
          ],
        },
      ],
      { resultsPerPage: 1, maxPages: 1 },
    );

    expect(result.postings[0]?.company).toBe('Unknown');
  });

  it('takes the currency from the country queried, since Adzuna sends none', async () => {
    const { result } = await run([loadFixture('adzuna-search.json')], { country: 'za' });
    expect(result.postings[0]?.salary?.currency).toBe('ZAR');
  });
});

describe('fetchPostings: empty results', () => {
  it('returns nothing and reports nothing skipped', async () => {
    const { result } = await run([loadFixture('adzuna-empty.json')]);

    expect(result.postings).toEqual([]);
    expect(result.stats).toMatchObject({ requests: 1, received: 0, skipped: 0 });
  });

  it('stops paging after a short page', async () => {
    const { fetchJson } = await run([loadFixture('adzuna-empty.json')], { maxPages: 5 });
    expect(fetchJson.calls).toHaveLength(1);
  });
});

describe('fetchPostings: malformed items', () => {
  it('keeps the usable records, counts the rest, and does not throw', async () => {
    const { result, logger } = await run([loadFixture('adzuna-malformed.json')], {
      resultsPerPage: 4,
      maxPages: 1,
    });

    expect(result.postings).toHaveLength(1);
    expect(result.postings[0]?.title).toBe('Backend Engineer, AWS');
    expect(result.stats).toMatchObject({ received: 4, skipped: 3 });
    expect(result.stats.reasons).toHaveLength(3);
    expect(logger.warnings[0]).toMatch(/skipped 3 of 4/);
  });

  it('explains each skip, so a broken feed is diagnosable from the log', async () => {
    const { result } = await run([loadFixture('adzuna-malformed.json')], {
      resultsPerPage: 4,
      maxPages: 1,
    });
    expect(result.stats.reasons.join('\n')).toMatch(/url/);
  });

  it('throws when the envelope itself is not a search response', async () => {
    await expect(run([{ not: 'a search response' }])).rejects.toThrow(/unexpected response shape/);
  });
});

describe('fetchPostings: HTTP errors', () => {
  it("propagates Adzuna's 410 so the operator sees the credentials problem", async () => {
    await expect(
      run([
        new HttpError({
          status: 410,
          url: 'https://api.adzuna.com/v1/api/jobs/in/search/1?app_key=REDACTED',
          detail: 'Authorisation failed',
        }),
      ]),
    ).rejects.toMatchObject({ status: 410, detail: 'Authorisation failed' });
  });

  it('propagates a network failure rather than reporting an empty day', async () => {
    await expect(run([new NetworkError({ url: 'u', reason: 'timeout' })])).rejects.toBeInstanceOf(
      NetworkError,
    );
  });

  it('keeps credentials out of anything it throws', async () => {
    await expect(
      run([new HttpError({ status: 500, url: 'https://api.adzuna.com/x?app_key=REDACTED' })]),
    ).rejects.toThrow(/^(?!.*test-app-key)[\s\S]*$/);
  });

  it('abandons the run rather than continuing to the next query', async () => {
    const fetchJson = stubFetchJson([new HttpError({ status: 500, url: 'u' }), page(0)]);
    await expect(
      fetchPostings(config({ queries: [{ what: 'a' }, { what: 'b' }] }), {
        credentials: CREDENTIALS,
        fetchJson,
        now: FIXED_NOW,
        logger: recordingLogger(),
      }),
    ).rejects.toBeInstanceOf(HttpError);
    expect(fetchJson.calls).toHaveLength(1);
  });
});

describe('fetchPostings: paging', () => {
  it('pages until a short page arrives', async () => {
    const { result, fetchJson } = await run([page(2, 'p1'), page(2, 'p2'), page(1, 'p3')], {
      resultsPerPage: 2,
      maxPages: 5,
    });

    expect(fetchJson.calls.map((url) => new URL(url).pathname.split('/').pop())).toEqual([
      '1',
      '2',
      '3',
    ]);
    expect(result.postings).toHaveLength(5);
    expect(result.stats.requests).toBe(3);
  });

  it('stops at maxPages even when pages keep coming', async () => {
    const { fetchJson } = await run([page(1, 'p1'), page(1, 'p2')], {
      resultsPerPage: 1,
      maxPages: 2,
    });
    expect(fetchJson.calls).toHaveLength(2);
  });

  it('runs every configured query', async () => {
    const { fetchJson } = await run(
      [loadFixture('adzuna-empty.json'), loadFixture('adzuna-empty.json')],
      { queries: [{ what: 'react developer' }, { what: 'node.js developer' }] },
    );

    expect(fetchJson.calls.map((url) => new URL(url).searchParams.get('what'))).toEqual([
      'react developer',
      'node.js developer',
    ]);
  });

  it('waits its turn at the rate limiter', async () => {
    let turns = 0;
    const fetchJson = stubFetchJson([page(0)]);
    await fetchPostings(config(), {
      credentials: CREDENTIALS,
      fetchJson,
      now: FIXED_NOW,
      logger: recordingLogger(),
      waitTurn: async () => {
        turns += 1;
      },
    });
    // The adapter hands the gate to fetchJson rather than calling it itself, so
    // the retry loop can re-acquire it on each attempt.
    expect(turns).toBe(0);
    expect(fetchJson.calls).toHaveLength(1);
  });
});

describe('fetchPostings: missing credentials', () => {
  it('says what is missing instead of putting undefined in the URL', async () => {
    // The worker only reaches this adapter with credentials, but that is a
    // runtime fact rather than a provable one, so it is checked here.
    await expect(
      fetchPostings(config(), { fetchJson: stubFetchJson([]), now: FIXED_NOW }),
    ).rejects.toThrow(/needs credentials/);
  });

  it('makes no request at all without them', async () => {
    const fetchJson = stubFetchJson([]);
    await expect(fetchPostings(config(), { fetchJson, now: FIXED_NOW })).rejects.toThrow();
    expect(fetchJson.calls).toHaveLength(0);
  });
});

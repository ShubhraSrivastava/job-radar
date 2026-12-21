// @ts-check

import { describe, expect, it } from 'vitest';

import { LEVER_BASE, fetchPostings, postingsUrl } from '../../src/adapters/lever.js';
import { HttpError } from '../../src/http/errors.js';
import { FIXED_NOW, loadFixture, recordingLogger, stubFetchJson } from '../helpers/fixtures.js';

/**
 * A Lever source config with the file defaults folded in.
 *
 * @param {Record<string, unknown>} [overrides] - fields to replace
 * @returns {any} the config
 */
function config(overrides = {}) {
  return {
    source: 'lever',
    enabled: true,
    region: 'global',
    locationFilter: 'india',
    limit: 100,
    maxPages: 5,
    boards: [{ token: 'leverdemo', company: 'Lever Demo' }],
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
  const result = await fetchPostings(config(overrides), { fetchJson, now: FIXED_NOW, logger });
  return { result, fetchJson, logger };
}

describe('postingsUrl', () => {
  it('builds the documented postings path with skip and limit', () => {
    const url = new URL(
      postingsUrl({ base: LEVER_BASE.global, token: 'leverdemo', skip: 100, limit: 100 }),
    );

    expect(url.origin + url.pathname).toBe('https://api.lever.co/v0/postings/leverdemo');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      mode: 'json',
      skip: '100',
      limit: '100',
    });
  });

  it('can address the EU instance', () => {
    expect(postingsUrl({ base: LEVER_BASE.eu, token: 'acme', skip: 0, limit: 10 })).toContain(
      'https://api.eu.lever.co/v0/postings/acme',
    );
  });
});

describe('fetchPostings: happy path', () => {
  it('normalizes the recorded postings', async () => {
    // Derived from a real `leverdemo` response, with the locations moved to
    // India so the filter under test has something to keep.
    const { result } = await run([loadFixture('lever-postings-india.json')]);

    expect(result.postings).toHaveLength(2);
    expect(result.stats).toMatchObject({ requests: 1, received: 2, skipped: 0 });
  });

  it('maps the fields the dashboard filters on', async () => {
    const { result } = await run([loadFixture('lever-postings-india.json')]);

    expect(result.postings[0]).toMatchObject({
      id: 'lever:leverdemo-ad208490-4052-4f91-a57e-433f2d1e484b',
      source: 'lever',
      title: 'Customer Success Manager',
      company: 'Lever Demo',
      location: 'Bengaluru, India',
      city: 'Bengaluru',
      url: 'https://jobs.lever.co/leverdemo/ad208490-4052-4f91-a57e-433f2d1e484b',
      fetchedAt: '2026-12-20T10:00:00.000Z',
    });
  });

  it('dates a posting from createdAt, which is epoch milliseconds', async () => {
    // Undocumented but present on every posting the live API returned.
    const { result } = await run([loadFixture('lever-postings-india.json')]);
    expect(result.postings[0]?.postedAt).toBe('2026-08-31T18:12:19.703Z');
  });

  it("takes the work mode from the board's own answer", async () => {
    const { result } = await run([loadFixture('lever-postings-india.json')]);

    expect(result.postings[0]?.workMode).toBe('hybrid');
    expect(result.postings[0]?.remote).toBe(false);
    expect(result.postings[1]?.workMode).toBe('remote');
    expect(result.postings[1]?.remote).toBe(true);
  });

  it("maps Lever's onsite spelling, and the one its docs use", async () => {
    for (const [value, expected] of [
      ['onsite', 'onsite'],
      ['on-site', 'onsite'],
      ['remote', 'remote'],
      ['hybrid', 'hybrid'],
    ]) {
      const { result } = await run([
        [
          {
            id: 'a',
            text: 'Backend Engineer',
            hostedUrl: 'https://jobs.lever.co/acme/a',
            createdAt: 1_765_000_000_000,
            workplaceType: value,
            descriptionPlain: 'Node.js.',
            categories: { location: 'Bengaluru, India' },
          },
        ],
      ]);
      expect(result.postings[0]?.workMode, value).toBe(expected);
    }
  });

  it('falls back to reading the text when workplaceType is unspecified', async () => {
    const { result } = await run([
      [
        {
          id: 'a',
          text: 'Backend Engineer',
          hostedUrl: 'https://jobs.lever.co/acme/a',
          createdAt: 1_765_000_000_000,
          workplaceType: 'unspecified',
          descriptionPlain: 'This is a fully remote role.',
          categories: { location: 'Bengaluru, India' },
        },
      ],
    ]);

    expect(result.postings[0]?.workMode).toBe('remote');
  });

  it('reads the skills out of the titled lists, not just the intro', async () => {
    // Lever splits an advert into an intro and a set of titled lists; the stack
    // is almost always in the lists, so reading only `descriptionPlain` would
    // miss nearly everything worth counting.
    const { result } = await run([
      [
        {
          id: 'a',
          text: 'Backend Engineer',
          hostedUrl: 'https://jobs.lever.co/acme/a',
          createdAt: 1_765_000_000_000,
          descriptionPlain: 'Join a scaling team.',
          lists: [{ text: 'Skill Set:', content: '<li>Kubernetes</li><li>Terraform</li>' }],
          additionalPlain: 'We also use GraphQL.',
          categories: { location: 'Bengaluru, India' },
        },
      ],
    ]);

    expect(result.postings[0]?.skills).toEqual(
      expect.arrayContaining(['Kubernetes', 'Terraform', 'GraphQL']),
    );
    expect(result.postings[0]?.description).toContain('Skill Set:');
  });

  it('keeps a structured salary range as the board states it', async () => {
    const { result } = await run([loadFixture('lever-postings-india.json')]);

    expect(result.postings[0]?.salary).toEqual({
      min: 85_000,
      max: 175_000,
      currency: 'USD',
      period: 'year',
    });
  });

  it.each([
    ['per-month-salary', 'month'],
    ['per-week-salary', 'week'],
    ['per-day-salary', 'day'],
    ['per-hour-wage', 'hour'],
  ])('maps the %s interval to %s', async (interval, period) => {
    const { result } = await run([
      [
        {
          id: 'a',
          text: 'Backend Engineer',
          hostedUrl: 'https://jobs.lever.co/acme/a',
          createdAt: 1_765_000_000_000,
          descriptionPlain: 'Node.js.',
          salaryRange: { min: 100, max: 200, currency: 'INR', interval },
          categories: { location: 'Bengaluru, India' },
        },
      ],
    ]);

    expect(result.postings[0]?.salary?.period).toBe(period);
  });

  it('gives no salary for a one-time payment, which is not a rate', async () => {
    const { result } = await run([
      [
        {
          id: 'a',
          text: 'Backend Engineer',
          hostedUrl: 'https://jobs.lever.co/acme/a',
          createdAt: 1_765_000_000_000,
          descriptionPlain: 'Node.js.',
          salaryRange: { min: 5000, max: 5000, currency: 'INR', interval: 'one-time' },
          categories: { location: 'Bengaluru, India' },
        },
      ],
    ]);

    expect(result.postings[0]?.salary).toBeNull();
  });

  it('gives no salary when the currency is not an ISO code', async () => {
    const { result } = await run([
      [
        {
          id: 'a',
          text: 'Backend Engineer',
          hostedUrl: 'https://jobs.lever.co/acme/a',
          createdAt: 1_765_000_000_000,
          descriptionPlain: 'Node.js.',
          salaryRange: { min: 100, max: 200, currency: 'rupees', interval: 'per-year-salary' },
          categories: { location: 'Bengaluru, India' },
        },
      ],
    ]);

    expect(result.postings[0]?.salary).toBeNull();
  });

  it('falls back to applyUrl when hostedUrl is missing', async () => {
    const { result } = await run([
      [
        {
          id: 'a',
          text: 'Backend Engineer',
          applyUrl: 'https://jobs.lever.co/acme/a/apply',
          createdAt: 1_765_000_000_000,
          descriptionPlain: 'Node.js.',
          categories: { location: 'Bengaluru, India' },
        },
      ],
    ]);

    expect(result.postings[0]?.url).toBe('https://jobs.lever.co/acme/a/apply');
  });
});

describe('fetchPostings: location filter', () => {
  it('leaves non-India roles out without counting them as skipped', async () => {
    // The unmodified recording is Atlanta and San Francisco.
    const { result } = await run([loadFixture('lever-postings.json')]);

    expect(result.stats.received).toBe(2);
    expect(result.postings).toEqual([]);
    expect(result.stats.skipped).toBe(0);
  });

  it('keeps everything when the filter is switched off', async () => {
    const { result } = await run([loadFixture('lever-postings.json')], {
      locationFilter: 'none',
    });
    expect(result.postings).toHaveLength(2);
  });

  it('keeps a remote role that names no location at all', async () => {
    const { result } = await run([
      [
        {
          id: 'a',
          text: 'Backend Engineer',
          hostedUrl: 'https://jobs.lever.co/acme/a',
          createdAt: 1_765_000_000_000,
          workplaceType: 'remote',
          descriptionPlain: 'Node.js.',
        },
      ],
    ]);

    expect(result.postings).toHaveLength(1);
    expect(result.postings[0]?.city).toBeNull();
  });
});

describe('fetchPostings: empty results', () => {
  it('returns nothing for an empty array, which is what an empty board sends', async () => {
    const { result } = await run([loadFixture('lever-empty.json')]);

    expect(result.postings).toEqual([]);
    expect(result.stats).toMatchObject({ requests: 1, received: 0, skipped: 0 });
  });

  it('stops paging after a short page', async () => {
    const { fetchJson } = await run([loadFixture('lever-empty.json')], { maxPages: 5 });
    expect(fetchJson.calls).toHaveLength(1);
  });
});

describe('fetchPostings: malformed items', () => {
  it('keeps the usable records, counts the rest, and does not throw', async () => {
    const { result, logger } = await run([loadFixture('lever-malformed.json')]);

    expect(result.postings).toHaveLength(1);
    expect(result.stats).toMatchObject({ received: 3, skipped: 2 });
    expect(logger.warnings[0]).toMatch(/skipped 2 of 3/);
  });

  it('throws when the response is not an array', async () => {
    // Lever answers with a bare top-level array, which its documentation omits.
    await expect(run([{ postings: [] }])).rejects.toThrow(/unexpected response shape/);
  });
});

describe('fetchPostings: HTTP errors', () => {
  it('propagates a 404, which is what an unknown board token gives', async () => {
    await expect(
      run([new HttpError({ status: 404, url: 'u', detail: 'Document not found' })]),
    ).rejects.toMatchObject({ status: 404, detail: 'Document not found' });
  });
});

describe('fetchPostings: paging', () => {
  it('advances skip by the page size until a short page arrives', async () => {
    /**
     * @param {number} count - postings on the page
     * @param {string} tag - keeps ids unique
     * @returns {Record<string, unknown>[]} the page
     */
    const page = (count, tag) =>
      Array.from({ length: count }, (_, index) => ({
        id: `${tag}-${index}`,
        text: 'Backend Engineer',
        hostedUrl: `https://jobs.lever.co/acme/${tag}-${index}`,
        createdAt: 1_765_000_000_000,
        descriptionPlain: 'Node.js.',
        categories: { location: 'Bengaluru, India' },
      }));

    const { result, fetchJson } = await run([page(2, 'a'), page(1, 'b')], {
      limit: 2,
      maxPages: 5,
    });

    expect(fetchJson.calls.map((url) => new URL(url).searchParams.get('skip'))).toEqual(['0', '2']);
    expect(result.postings).toHaveLength(3);
  });

  it('fetches every configured board', async () => {
    const { fetchJson } = await run(
      [loadFixture('lever-empty.json'), loadFixture('lever-empty.json')],
      {
        boards: [
          { token: 'acme', company: 'Acme' },
          { token: 'globex', company: 'Globex' },
        ],
      },
    );

    expect(fetchJson.calls.map((url) => new URL(url).pathname)).toEqual([
      '/v0/postings/acme',
      '/v0/postings/globex',
    ]);
  });
});

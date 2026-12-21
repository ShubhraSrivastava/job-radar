// @ts-check

import { describe, expect, it } from 'vitest';

import { boardUrl, fetchPostings } from '../../src/adapters/greenhouse.js';
import { HttpError } from '../../src/http/errors.js';
import { FIXED_NOW, loadFixture, recordingLogger, stubFetchJson } from '../helpers/fixtures.js';

/**
 * A Greenhouse source config with the file defaults folded in.
 *
 * @param {Record<string, unknown>} [overrides] - fields to replace
 * @returns {any} the config
 */
function config(overrides = {}) {
  return {
    source: 'greenhouse',
    enabled: true,
    locationFilter: 'india',
    boards: [{ token: 'figma', company: 'Figma' }],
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
    fetchJson,
    now: FIXED_NOW,
    logger,
  });
  return { result, fetchJson, logger };
}

describe('boardUrl', () => {
  it('asks for the board with descriptions included', () => {
    expect(boardUrl('databricks')).toBe(
      'https://boards-api.greenhouse.io/v1/boards/databricks/jobs?content=true',
    );
  });

  it('escapes a token rather than splicing it into the path raw', () => {
    expect(boardUrl('a/b')).toContain('/boards/a%2Fb/jobs');
  });
});

describe('fetchPostings: happy path', () => {
  it('keeps the India roles from the recorded Figma board', async () => {
    // The fixture is a real response: four jobs, two of them in Bengaluru.
    const { result } = await run([loadFixture('greenhouse-jobs.json')]);

    expect(result.postings).toHaveLength(2);
    expect(result.stats).toMatchObject({ requests: 1, received: 4, skipped: 0 });
    expect(result.postings.map((posting) => posting.city)).toEqual(['Bengaluru', 'Bengaluru']);
  });

  it('maps the fields the dashboard filters on', async () => {
    const { result } = await run([loadFixture('greenhouse-jobs.json')]);

    expect(result.postings[0]).toMatchObject({
      id: 'greenhouse:figma-5579204004',
      source: 'greenhouse',
      externalId: 'figma-5579204004',
      title: 'Account Executive, Enterprise (Bengaluru, India)',
      company: 'Figma',
      location: 'Bengaluru, India',
      city: 'Bengaluru',
      url: 'https://boards.greenhouse.io/figma/jobs/5579204004?gh_jid=5579204004',
      fetchedAt: '2026-12-20T10:00:00.000Z',
    });
  });

  it('prefixes the id with the board token, so two boards cannot collide', async () => {
    const { result } = await run([loadFixture('greenhouse-jobs.json')], {
      boards: [{ token: 'databricks', company: 'Databricks' }],
    });
    expect(result.postings[0]?.externalId.startsWith('databricks-')).toBe(true);
  });

  it('dates a posting from first_published, not from updated_at', async () => {
    // updated_at moves whenever anyone touches the requisition; using it would
    // make every edited job look newly posted and distort the daily trend.
    const { result } = await run([loadFixture('greenhouse-jobs.json')]);
    expect(result.postings[0]?.postedAt).toBe('2025-07-22T03:53:16.000Z');
  });

  it('turns the escaped HTML description into readable text', async () => {
    const { result } = await run([loadFixture('greenhouse-jobs.json')]);
    const description = result.postings[0]?.description ?? '';

    expect(description).not.toMatch(/<[a-z/][^>]*>/i);
    expect(description).not.toMatch(/&(?:[a-z]+|#x?[0-9a-f]+);/i);
    expect(description).toContain('Figma');
  });

  it('does not mark descriptions as truncated by the source', async () => {
    // Unlike Adzuna, Greenhouse sends the whole advert, so this source's skill
    // counts are not systematically short.
    const { result } = await run([loadFixture('greenhouse-jobs.json')]);
    expect(result.postings.every((p) => p.descriptionTruncatedBySource === false)).toBe(true);
  });

  it('returns no salary, because the list endpoint carries none', async () => {
    // Pay lives in `pay_input_ranges` on the single-job endpoint, in cents and
    // often as several zone ranges; `pay_transparency` on the list is null even
    // when those ranges exist.
    const { result } = await run([loadFixture('greenhouse-jobs.json')]);
    expect(result.postings.every((posting) => posting.salary === null)).toBe(true);
  });

  it('prefers the company name the API gives over the one in config', async () => {
    const { result } = await run(
      [
        {
          jobs: [
            {
              id: 1,
              title: 'Backend Engineer',
              content: '<p>Node.js in Bengaluru.</p>',
              absolute_url: 'https://boards.greenhouse.io/x/jobs/1',
              company_name: 'Acme Technologies Pvt Ltd',
              first_published: '2026-12-01T00:00:00Z',
              location: { name: 'Bengaluru, India' },
            },
          ],
        },
      ],
      { boards: [{ token: 'x', company: 'Acme' }] },
    );

    expect(result.postings[0]?.company).toBe('Acme Technologies Pvt Ltd');
  });

  it('falls back to the configured company when the API omits one', async () => {
    const { result } = await run(
      [
        {
          jobs: [
            {
              id: 1,
              title: 'Backend Engineer',
              content: '<p>Node.js in Bengaluru.</p>',
              absolute_url: 'https://boards.greenhouse.io/x/jobs/1',
              first_published: '2026-12-01T00:00:00Z',
              location: { name: 'Bengaluru, India' },
            },
          ],
        },
      ],
      { boards: [{ token: 'x', company: 'Acme' }] },
    );

    expect(result.postings[0]?.company).toBe('Acme');
  });

  it('reads the location from offices when the job has no location of its own', async () => {
    const { result } = await run([
      {
        jobs: [
          {
            id: 1,
            title: 'Backend Engineer',
            content: '<p>Node.js.</p>',
            absolute_url: 'https://boards.greenhouse.io/figma/jobs/1',
            first_published: '2026-12-01T00:00:00Z',
            offices: [{ name: 'Pune, India' }],
          },
        ],
      },
    ]);

    expect(result.postings[0]?.city).toBe('Pune');
  });

  it('fetches every configured board', async () => {
    const { fetchJson } = await run(
      [loadFixture('greenhouse-empty.json'), loadFixture('greenhouse-empty.json')],
      {
        boards: [
          { token: 'databricks', company: 'Databricks' },
          { token: 'stripe', company: 'Stripe' },
        ],
      },
    );

    expect(fetchJson.calls).toEqual([boardUrl('databricks'), boardUrl('stripe')]);
  });

  it('makes exactly one request per board, because the API does not paginate', async () => {
    // Verified against a live 152-job board: `page`, `per_page` and `limit` each
    // returned the full list, so there is nothing to page through.
    const { fetchJson } = await run([loadFixture('greenhouse-jobs.json')]);
    expect(fetchJson.calls).toHaveLength(1);
  });
});

describe('fetchPostings: against a recorded engineering board', () => {
  // Five real Twilio jobs recorded from the live board with `content=true`: four
  // engineering roles in India and one in the US. The Figma fixture above proves
  // the mapping; this one proves the thing the project actually exists to do,
  // which is read a stack out of a real advert.
  const fixture = () => loadFixture('greenhouse-engineering.json');

  /**
   * @param {Record<string, unknown>} [overrides] - config overrides
   * @returns {Promise<import('../../src/adapters/adzuna.js').FetchResult>} the result
   */
  async function twilio(overrides = {}) {
    const { result } = await run([fixture()], {
      boards: [{ token: 'twilio', company: 'Twilio' }],
      ...overrides,
    });
    return result;
  }

  it('keeps the four India roles and leaves the US one out', async () => {
    const result = await twilio();

    expect(result.stats).toMatchObject({ received: 5, skipped: 0 });
    expect(result.postings).toHaveLength(4);
  });

  it('reads a real stack out of a real advert', async () => {
    const result = await twilio();
    const lead = result.postings.find((posting) => posting.title.includes('Tech Lead'));

    expect(lead?.skills).toEqual(
      expect.arrayContaining(['Java', 'Python', 'React', 'Node.js', 'AWS', 'Spring Boot', 'SQL']),
    );
  });

  it('finds skills named only in the requirements, past the stored description cap', async () => {
    // These adverts run to 14 000 characters of HTML and name the stack near the
    // end, which is exactly the case that truncating before extraction would lose.
    const result = await twilio();
    const manager = result.postings.find((posting) => posting.title.includes('Senior Manager'));

    expect(manager?.description.length).toBeLessThanOrEqual(4000);
    expect(manager?.skills).toEqual(
      expect.arrayContaining(['Lambda', 'EKS', 'DynamoDB', 'Kafka', 'Kubernetes', 'Terraform']),
    );
  });

  it('finds a skill in every engineering posting', async () => {
    const result = await twilio();
    for (const posting of result.postings) {
      expect(posting.skills.length, posting.title).toBeGreaterThan(0);
    }
  });

  it('reads seniority from the advert, not from the level code in the title', async () => {
    // "L3", "L5" and "L6" are Twilio's own ladder and mean nothing outside it.
    const result = await twilio();
    const byTitle = Object.fromEntries(
      result.postings.map((posting) => [posting.title, posting.seniority]),
    );

    expect(byTitle['Principal, Machine Learning Engineer (L5)']).toBe('staff');
    expect(byTitle['Senior Manager, Software Engineering (L5)']).toBe('senior');
  });

  it('treats "Remote - India" as in India but not as a city', async () => {
    const result = await twilio();
    const remote = result.postings.find((posting) => posting.location === 'Remote - India');

    expect(remote).toBeDefined();
    expect(remote?.city).toBeNull();
    expect(remote?.workMode).toBe('remote');
  });
});

describe('fetchPostings: location filter', () => {
  it('leaves non-India roles out without counting them as skipped', async () => {
    // A Figma role in San Francisco is a perfectly good posting that is simply
    // not part of this radar; counting it as skipped would make the source look
    // broken in meta.json.
    const { result } = await run([loadFixture('greenhouse-jobs.json')]);

    expect(result.stats.received).toBe(4);
    expect(result.postings).toHaveLength(2);
    expect(result.stats.skipped).toBe(0);
  });

  it('keeps everything when the filter is switched off', async () => {
    const { result } = await run([loadFixture('greenhouse-jobs.json')], {
      locationFilter: 'none',
    });
    expect(result.postings).toHaveLength(4);
  });
});

describe('fetchPostings: empty results', () => {
  it('returns nothing and reports nothing skipped', async () => {
    const { result } = await run([loadFixture('greenhouse-empty.json')]);

    expect(result.postings).toEqual([]);
    expect(result.stats).toMatchObject({ requests: 1, received: 0, skipped: 0 });
  });
});

describe('fetchPostings: malformed items', () => {
  it('keeps the usable records, counts the rest, and does not throw', async () => {
    const { result, logger } = await run([loadFixture('greenhouse-malformed.json')]);

    expect(result.postings).toHaveLength(1);
    expect(result.stats).toMatchObject({ received: 4, skipped: 3 });
    expect(logger.warnings[0]).toMatch(/skipped 3 of 4/);
  });

  it('names the board in each skip reason', async () => {
    const { result } = await run([loadFixture('greenhouse-malformed.json')]);
    expect(result.stats.reasons.some((reason) => reason.includes('figma'))).toBe(true);
  });

  it('throws when the envelope has no jobs array', async () => {
    await expect(run([{ meta: { total: 0 } }])).rejects.toThrow(/unexpected response shape/);
  });

  it('names the board when the envelope is wrong', async () => {
    await expect(run([[]])).rejects.toThrow(/board "figma"/);
  });
});

describe('fetchPostings: HTTP errors', () => {
  it('fails when the only configured board 404s', async () => {
    // One board configured means one board failing is every board failing, so
    // the source is genuinely down and must say so.
    await expect(
      run([
        new HttpError({
          status: 404,
          url: boardUrl('nosuchboard'),
          detail: 'Job not found',
        }),
      ]),
    ).rejects.toThrow(/every board failed/);
  });

  it('keeps going past a dead board and returns the boards that worked', async () => {
    const fetchJson = stubFetchJson([
      new HttpError({ status: 500, url: boardUrl('databricks') }),
      loadFixture('greenhouse-jobs.json'),
    ]);

    const result = await fetchPostings(
      config({
        boards: [
          { token: 'databricks', company: 'Databricks' },
          { token: 'figma', company: 'Figma' },
        ],
      }),
      { fetchJson, now: FIXED_NOW, logger: recordingLogger() },
    );

    // Both boards were attempted, and the live one's postings came through.
    expect(fetchJson.calls).toHaveLength(2);
    expect(result.postings.length).toBeGreaterThan(0);
    expect(result.postings.every((posting) => posting.company === 'Figma')).toBe(true);
  });

  it('names the dead board in the skip reasons so the failure is not silent', async () => {
    const fetchJson = stubFetchJson([
      new HttpError({ status: 500, url: boardUrl('databricks') }),
      loadFixture('greenhouse-jobs.json'),
    ]);

    const result = await fetchPostings(
      config({
        boards: [
          { token: 'databricks', company: 'Databricks' },
          { token: 'figma', company: 'Figma' },
        ],
      }),
      { fetchJson, now: FIXED_NOW, logger: recordingLogger() },
    );

    expect(result.stats.reasons.some((reason) => reason.includes('databricks'))).toBe(true);
  });

  it('warns about a dead board', async () => {
    const fetchJson = stubFetchJson([
      new HttpError({ status: 500, url: boardUrl('databricks') }),
      loadFixture('greenhouse-jobs.json'),
    ]);
    const logger = recordingLogger();

    await fetchPostings(
      config({
        boards: [
          { token: 'databricks', company: 'Databricks' },
          { token: 'figma', company: 'Figma' },
        ],
      }),
      { fetchJson, now: FIXED_NOW, logger },
    );

    // Structured, so Logs Insights can filter on the event name rather than
    // matching free text.
    expect(
      logger.events.some(
        (line) =>
          typeof line === 'object' &&
          line !== null &&
          /** @type {any} */ (line).event === 'greenhouse.board_failed' &&
          /** @type {any} */ (line).board === 'databricks',
      ),
    ).toBe(true);
  });

  it('counts a tolerated failure so the run summary can show it', async () => {
    // Without this a retired board is invisible: the source reports ok forever.
    const fetchJson = stubFetchJson([
      new HttpError({ status: 500, url: boardUrl('databricks') }),
      loadFixture('greenhouse-jobs.json'),
    ]);

    const result = await fetchPostings(
      config({
        boards: [
          { token: 'databricks', company: 'Databricks' },
          { token: 'figma', company: 'Figma' },
        ],
      }),
      { fetchJson, now: FIXED_NOW, logger: recordingLogger() },
    );

    expect(result.stats.failedRequests).toBe(1);
  });

  it('reports no failed requests when every board answers', async () => {
    const { result } = await run([loadFixture('greenhouse-jobs.json')]);
    expect(result.stats.failedRequests).toBe(0);
  });

  it('does not count a dead board towards received', async () => {
    const fetchJson = stubFetchJson([
      new HttpError({ status: 500, url: boardUrl('databricks') }),
      loadFixture('greenhouse-empty.json'),
    ]);

    const result = await fetchPostings(
      config({
        boards: [
          { token: 'databricks', company: 'Databricks' },
          { token: 'figma', company: 'Figma' },
        ],
      }),
      { fetchJson, now: FIXED_NOW, logger: recordingLogger() },
    );

    // Two requests were made; only the one that answered contributed items.
    expect(result.stats).toMatchObject({ requests: 2, received: 0 });
  });

  it('fails only when every board failed, naming them all', async () => {
    const fetchJson = stubFetchJson([
      new HttpError({ status: 500, url: boardUrl('databricks') }),
      new HttpError({ status: 404, url: boardUrl('stripe') }),
    ]);

    await expect(
      fetchPostings(
        config({
          boards: [
            { token: 'databricks', company: 'Databricks' },
            { token: 'stripe', company: 'Stripe' },
          ],
        }),
        { fetchJson, now: FIXED_NOW, logger: recordingLogger() },
      ),
    ).rejects.toThrow(/every board failed \(databricks, stripe\)/);

    // Every board was tried before giving up, rather than stopping at the first.
    expect(fetchJson.calls).toHaveLength(2);
  });

  it('tolerates a board whose envelope is the wrong shape', async () => {
    const fetchJson = stubFetchJson([{ meta: { total: 0 } }, loadFixture('greenhouse-jobs.json')]);

    const result = await fetchPostings(
      config({
        boards: [
          { token: 'databricks', company: 'Databricks' },
          { token: 'figma', company: 'Figma' },
        ],
      }),
      { fetchJson, now: FIXED_NOW, logger: recordingLogger() },
    );

    expect(result.postings.length).toBeGreaterThan(0);
    expect(result.stats.reasons.some((reason) => /unexpected response shape/.test(reason))).toBe(
      true,
    );
  });
});

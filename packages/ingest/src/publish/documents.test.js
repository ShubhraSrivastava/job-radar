// @ts-check

import { describe, expect, it } from 'vitest';

import { DATA_CONTRACT_VERSION } from '@job-radar/core';

import {
  buildMetaDocument,
  buildPostingsDocument,
  buildTrendsDocument,
  changeRatio,
  trendWindow,
} from './documents.js';
import { FIXED_NOW, samplePosting } from '../../tests/helpers/fixtures.js';

describe('buildPostingsDocument', () => {
  it('stamps the contract version and the generation time', () => {
    const document = buildPostingsDocument([], { now: FIXED_NOW });

    expect(document).toMatchObject({
      contractVersion: DATA_CONTRACT_VERSION,
      generatedAt: '2026-12-20T10:00:00.000Z',
      count: 0,
      postings: [],
    });
  });

  it('reports the count alongside the postings', () => {
    const document = buildPostingsDocument(
      [samplePosting({ externalId: 'a' }), samplePosting({ externalId: 'b' })],
      { now: FIXED_NOW },
    );
    expect(document.count).toBe(2);
    expect(document.postings).toHaveLength(2);
  });

  it('cuts descriptions to the published length, leaving the stored one alone', () => {
    const posting = samplePosting({ description: 'word '.repeat(500) });
    const document = buildPostingsDocument([posting], { now: FIXED_NOW });

    expect(document.postings[0]?.description.length).toBeLessThanOrEqual(600);
    expect(posting.description.length).toBeGreaterThan(600);
  });

  it('keeps a short description exactly as it was', () => {
    const document = buildPostingsDocument([samplePosting({ description: 'Node.js and AWS.' })], {
      now: FIXED_NOW,
    });
    expect(document.postings[0]?.description).toBe('Node.js and AWS.');
  });

  it('refuses to publish a posting that does not satisfy the contract', () => {
    // The dashboard reads a static file with no recourse if it is malformed, so
    // this is the only place the mistake can be caught.
    const broken = { ...samplePosting(), url: 'not-a-url' };
    expect(() => buildPostingsDocument([broken], { now: FIXED_NOW })).toThrow(
      /postings\.json is invalid: postings\.0\.url/,
    );
  });
});

describe('changeRatio', () => {
  it('returns null without two full periods to compare', () => {
    expect(changeRatio([])).toBeNull();
    expect(changeRatio(Array.from({ length: 59 }, () => 1))).toBeNull();
  });

  it('returns null when the earlier period is empty', () => {
    // Dividing by zero would make every newly-seen skill look infinitely hot.
    const counts = [...Array.from({ length: 30 }, () => 0), ...Array.from({ length: 30 }, () => 5)];
    expect(changeRatio(counts)).toBeNull();
  });

  it('reports a rise as a positive ratio', () => {
    const counts = [...Array.from({ length: 30 }, () => 2), ...Array.from({ length: 30 }, () => 3)];
    expect(changeRatio(counts)).toBeCloseTo(0.5, 10);
  });

  it('reports a fall as a negative ratio', () => {
    const counts = [...Array.from({ length: 30 }, () => 4), ...Array.from({ length: 30 }, () => 3)];
    expect(changeRatio(counts)).toBeCloseTo(-0.25, 10);
  });

  it('reports no change as zero', () => {
    expect(changeRatio(Array.from({ length: 60 }, () => 3))).toBe(0);
  });

  it('ignores anything before the two periods it compares', () => {
    const counts = [
      ...Array.from({ length: 30 }, () => 1000),
      ...Array.from({ length: 30 }, () => 2),
      ...Array.from({ length: 30 }, () => 3),
    ];
    expect(changeRatio(counts)).toBeCloseTo(0.5, 10);
  });
});

describe('buildTrendsDocument', () => {
  it('produces a dense series, with explicit zeros for quiet days', () => {
    // A sparse series would let a chart join two distant points with a straight
    // line and invent a trend across the gap.
    const counts = new Map([['React', new Map([['2026-12-18', 3]])]]);
    const document = buildTrendsDocument(counts, { windowDays: 7, now: FIXED_NOW });

    expect(document.skills[0]?.series).toHaveLength(7);
    expect(document.skills[0]?.series.map((point) => point.count)).toEqual([0, 0, 0, 0, 3, 0, 0]);
  });

  it('covers the window ending today', () => {
    const document = buildTrendsDocument(new Map([['React', new Map([['2026-12-20', 1]])]]), {
      windowDays: 3,
      now: FIXED_NOW,
    });

    expect(document.skills[0]?.series.map((point) => point.date)).toEqual([
      '2026-12-18',
      '2026-12-19',
      '2026-12-20',
    ]);
  });

  it('totals the window, not just the last day', () => {
    const counts = new Map([
      [
        'React',
        new Map([
          ['2026-12-18', 3],
          ['2026-12-20', 4],
        ]),
      ],
    ]);
    expect(buildTrendsDocument(counts, { windowDays: 7, now: FIXED_NOW }).skills[0]?.total).toBe(7);
  });

  it('sorts by demand, then by name so the order is stable', () => {
    const counts = new Map([
      ['AWS', new Map([['2026-12-20', 2]])],
      ['React', new Map([['2026-12-20', 9]])],
      ['Go', new Map([['2026-12-20', 2]])],
    ]);

    expect(
      buildTrendsDocument(counts, { windowDays: 7, now: FIXED_NOW }).skills.map((s) => s.skill),
    ).toEqual(['React', 'AWS', 'Go']);
  });

  it('leaves out a skill with no demand in the window at all', () => {
    const counts = new Map([
      ['React', new Map([['2026-12-20', 1]])],
      ['COBOL', new Map([['2026-01-01', 4]])],
    ]);

    expect(
      buildTrendsDocument(counts, { windowDays: 7, now: FIXED_NOW }).skills.map((s) => s.skill),
    ).toEqual(['React']);
  });

  it('publishes an empty skill list rather than failing when nothing was counted', () => {
    const document = buildTrendsDocument(new Map(), { windowDays: 7, now: FIXED_NOW });
    expect(document.skills).toEqual([]);
    expect(document.windowDays).toBe(7);
  });
});

describe('buildMetaDocument', () => {
  it('marks a source that succeeded as ok, with no error field', () => {
    const document = buildMetaDocument(
      [
        {
          source: 'adzuna',
          lastSuccessAt: '2026-12-20T10:00:00.000Z',
          lastRunCount: 42,
          lastError: null,
        },
      ],
      { now: FIXED_NOW },
    );

    expect(document.sources[0]).toEqual({
      source: 'adzuna',
      lastSuccessAt: '2026-12-20T10:00:00.000Z',
      lastRunCount: 42,
      status: 'ok',
    });
  });

  it('marks a source that has succeeded before but just failed as stale', () => {
    const document = buildMetaDocument(
      [
        {
          source: 'adzuna',
          lastSuccessAt: '2026-12-19T10:00:00.000Z',
          lastRunCount: 42,
          lastError: 'HTTP 410: Authorisation failed',
        },
      ],
      { now: FIXED_NOW },
    );

    expect(document.sources[0]).toMatchObject({
      status: 'stale',
      error: 'HTTP 410: Authorisation failed',
      lastSuccessAt: '2026-12-19T10:00:00.000Z',
    });
  });

  it('marks a source that has never succeeded as failed', () => {
    const document = buildMetaDocument(
      [{ source: 'lever', lastSuccessAt: null, lastRunCount: 0, lastError: 'HTTP 404' }],
      { now: FIXED_NOW },
    );
    expect(document.sources[0]?.status).toBe('failed');
  });

  it('marks a configured source that has never run at all as failed', () => {
    const document = buildMetaDocument(
      [{ source: 'lever', lastSuccessAt: null, lastRunCount: 0, lastError: null }],
      { now: FIXED_NOW },
    );
    expect(document.sources[0]).toEqual({
      source: 'lever',
      lastSuccessAt: null,
      lastRunCount: 0,
      status: 'failed',
    });
  });

  it('truncates a long error, since this file is published to the web', () => {
    const document = buildMetaDocument(
      [
        {
          source: 'adzuna',
          lastSuccessAt: '2026-12-19T10:00:00.000Z',
          lastRunCount: 1,
          lastError: 'x'.repeat(2000),
        },
      ],
      { now: FIXED_NOW },
    );
    expect(document.sources[0]?.error?.length).toBeLessThanOrEqual(500);
  });

  it('sorts by source name', () => {
    const document = buildMetaDocument(
      [
        { source: 'lever', lastSuccessAt: null, lastRunCount: 0, lastError: null },
        {
          source: 'adzuna',
          lastSuccessAt: '2026-12-20T10:00:00.000Z',
          lastRunCount: 1,
          lastError: null,
        },
      ],
      { now: FIXED_NOW },
    );
    expect(document.sources.map((source) => source.source)).toEqual(['adzuna', 'lever']);
  });
});

describe('trendWindow', () => {
  it('gives the inclusive bounds of the window', () => {
    expect(trendWindow(7, FIXED_NOW)).toEqual({ from: '2026-12-14', to: '2026-12-20' });
  });

  it('is a single day for a one-day window', () => {
    expect(trendWindow(1, FIXED_NOW)).toEqual({ from: '2026-12-20', to: '2026-12-20' });
  });
});

describe('buildMetaDocument: disabled sources', () => {
  /**
   * @param {Record<string, unknown>} overrides - state fields to override
   * @returns {any} one source's state
   */
  const state = (overrides) => ({
    source: 'lever',
    lastSuccessAt: null,
    lastRunCount: 0,
    lastError: null,
    ...overrides,
  });

  it('reports a switched-off source as disabled, not failed', () => {
    // Before this, a source you turned off yourself was published as `failed`,
    // which is the same word the panel uses for an adapter that is broken.
    const document = buildMetaDocument([state({ enabled: false })], { now: FIXED_NOW });
    expect(document.sources[0]?.status).toBe('disabled');
  });

  it('still reports an enabled source that has never run as failed', () => {
    const document = buildMetaDocument([state({ enabled: true })], { now: FIXED_NOW });
    expect(document.sources[0]?.status).toBe('failed');
  });

  it('treats a missing enabled flag as enabled, so old callers are unaffected', () => {
    const document = buildMetaDocument([state({})], { now: FIXED_NOW });
    expect(document.sources[0]?.status).toBe('failed');
  });

  it('prefers disabled over stale for a source switched off after a failure', () => {
    const document = buildMetaDocument(
      [state({ enabled: false, lastSuccessAt: '2026-12-01T00:00:00.000Z', lastError: 'boom' })],
      { now: FIXED_NOW },
    );
    expect(document.sources[0]?.status).toBe('disabled');
  });

  it('publishes no error for a disabled source', () => {
    // The stored message describes a run nobody is waiting on any more.
    const document = buildMetaDocument(
      [state({ enabled: false, lastSuccessAt: '2026-12-01T00:00:00.000Z', lastError: 'boom' })],
      { now: FIXED_NOW },
    );
    expect(document.sources[0]).not.toHaveProperty('error');
  });

  it('keeps the last good run visible while the source is off', () => {
    const document = buildMetaDocument(
      [state({ enabled: false, lastSuccessAt: '2026-12-01T00:00:00.000Z', lastRunCount: 7 })],
      { now: FIXED_NOW },
    );
    expect(document.sources[0]).toMatchObject({
      lastSuccessAt: '2026-12-01T00:00:00.000Z',
      lastRunCount: 7,
    });
  });
});

describe('buildMetaDocument: partial degradation', () => {
  /**
   * @param {Record<string, unknown>} overrides - state fields to override
   * @returns {any} a healthy source's state
   */
  const healthy = (overrides) => ({
    source: 'greenhouse',
    lastSuccessAt: '2026-12-20T10:00:00.000Z',
    lastRunCount: 40,
    lastError: null,
    enabled: true,
    ...overrides,
  });

  it('publishes the count when the source ran with a dead endpoint', () => {
    // One retired company board means that company's jobs quietly vanish. The
    // source is genuinely ok, so the status stays ok and the count says why the
    // numbers look thin.
    const document = buildMetaDocument([healthy({ lastFailedRequests: 1 })], { now: FIXED_NOW });
    expect(document.sources[0]).toMatchObject({ status: 'ok', failedRequests: 1 });
  });

  it('omits the field entirely when everything answered', () => {
    const document = buildMetaDocument([healthy({ lastFailedRequests: 0 })], { now: FIXED_NOW });
    expect(document.sources[0]).not.toHaveProperty('failedRequests');
  });

  it('omits it when the state predates the field', () => {
    const document = buildMetaDocument([healthy({})], { now: FIXED_NOW });
    expect(document.sources[0]).not.toHaveProperty('failedRequests');
  });

  it('does not report it on a stale source, where the error says more', () => {
    const document = buildMetaDocument(
      [healthy({ lastFailedRequests: 1, lastError: 'connection reset' })],
      { now: FIXED_NOW },
    );
    expect(document.sources[0]?.status).toBe('stale');
    expect(document.sources[0]).not.toHaveProperty('failedRequests');
  });

  it('does not report it on a disabled source', () => {
    const document = buildMetaDocument([healthy({ lastFailedRequests: 1, enabled: false })], {
      now: FIXED_NOW,
    });
    expect(document.sources[0]).not.toHaveProperty('failedRequests');
  });
});

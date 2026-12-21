// @ts-check

import { describe, expect, it } from 'vitest';

import { DATA_CONTRACT_VERSION } from '../version.js';
import {
  SAVED_STATUSES,
  SOURCE_STATUSES,
  dateKeySchema,
  metaDocumentSchema,
  parseDocument,
  postingsDocumentSchema,
  savedStateSchema,
  skillTrendSchema,
  sourceStatusSchema,
  trendsDocumentSchema,
} from './documents.js';

const NOW = '2026-12-21T08:00:00Z';

const posting = {
  id: 'lever:abc',
  source: 'lever',
  externalId: 'abc',
  title: 'Staff Engineer',
  company: 'Acme',
  location: 'Remote, India',
  city: null,
  remote: true,
  seniority: 'staff',
  salary: null,
  description: 'Platform work.',
  skills: ['AWS'],
  url: 'https://example.com/a',
  postedAt: NOW,
  fetchedAt: NOW,
  expiresAt: 1_800_000_000,
};

describe('dateKeySchema', () => {
  it.each(['2026-12-21', '2026-01-01', '2028-02-29'])('accepts %s', (value) => {
    expect(dateKeySchema.safeParse(value).success).toBe(true);
  });

  it.each(['21-12-2026', '2026-12-21T00:00:00Z', '2026-13-01', '2026-12-32', ''])(
    'rejects %s',
    (value) => {
      expect(dateKeySchema.safeParse(value).success).toBe(false);
    },
  );
});

describe('postingsDocumentSchema', () => {
  const document = { contractVersion: 1, generatedAt: NOW, count: 1, postings: [posting] };

  it('accepts a well-formed document', () => {
    expect(postingsDocumentSchema.safeParse(document).success).toBe(true);
  });

  it('accepts an empty document, which is what a first run produces', () => {
    expect(postingsDocumentSchema.safeParse({ ...document, count: 0, postings: [] }).success).toBe(
      true,
    );
  });

  it.each([
    ['a missing contractVersion', { contractVersion: undefined }],
    ['a zero contractVersion', { contractVersion: 0 }],
    ['a missing generatedAt', { generatedAt: undefined }],
    ['a negative count', { count: -1 }],
    ['postings that are not an array', { postings: {} }],
    ['a malformed posting', { postings: [{ ...posting, url: 'nope' }] }],
  ])('rejects %s', (_label, overrides) => {
    expect(postingsDocumentSchema.safeParse({ ...document, ...overrides }).success).toBe(false);
  });
});

describe('trendsDocumentSchema', () => {
  const trend = {
    skill: 'React',
    total: 42,
    change30d: 0.25,
    series: [
      { date: '2026-12-20', count: 2 },
      { date: '2026-12-21', count: 3 },
    ],
  };
  const document = { contractVersion: 1, generatedAt: NOW, windowDays: 90, skills: [trend] };

  it('accepts a well-formed document', () => {
    expect(trendsDocumentSchema.safeParse(document).success).toBe(true);
  });

  it('accepts a null change30d, meaning there is no earlier period to compare', () => {
    expect(skillTrendSchema.safeParse({ ...trend, change30d: null }).success).toBe(true);
  });

  it('accepts a negative change30d, because demand can fall', () => {
    expect(skillTrendSchema.safeParse({ ...trend, change30d: -0.4 }).success).toBe(true);
  });

  it('accepts a zero count in the series, which a dense axis requires', () => {
    expect(
      skillTrendSchema.safeParse({ ...trend, series: [{ date: '2026-12-21', count: 0 }] }).success,
    ).toBe(true);
  });

  it.each([
    ['a zero windowDays', { windowDays: 0 }],
    ['a negative total', { skills: [{ ...trend, total: -1 }] }],
    ['a negative count', { skills: [{ ...trend, series: [{ date: '2026-12-21', count: -1 }] }] }],
    [
      'an instant where a date key belongs',
      { skills: [{ ...trend, series: [{ date: NOW, count: 1 }] }] },
    ],
    ['an empty skill name', { skills: [{ ...trend, skill: '' }] }],
  ])('rejects %s', (_label, overrides) => {
    expect(trendsDocumentSchema.safeParse({ ...document, ...overrides }).success).toBe(false);
  });
});

describe('metaDocumentSchema', () => {
  const document = {
    contractVersion: 1,
    generatedAt: NOW,
    sources: [{ source: 'adzuna', lastSuccessAt: NOW, lastRunCount: 42, status: 'ok' }],
  };

  it('accepts a well-formed document', () => {
    expect(metaDocumentSchema.safeParse(document).success).toBe(true);
  });

  it('accepts a stale source carrying the error that caused it', () => {
    expect(
      sourceStatusSchema.safeParse({
        source: 'lever',
        lastSuccessAt: NOW,
        lastRunCount: 0,
        status: 'stale',
        error: 'HTTP 503 from api.lever.co',
      }).success,
    ).toBe(true);
  });

  it('accepts a never-succeeded source with a null lastSuccessAt', () => {
    expect(
      sourceStatusSchema.safeParse({
        source: 'lever',
        lastSuccessAt: null,
        lastRunCount: 0,
        status: 'failed',
      }).success,
    ).toBe(true);
  });

  it.each([...SOURCE_STATUSES])('accepts the %s status', (status) => {
    expect(
      sourceStatusSchema.safeParse({
        source: 'adzuna',
        lastSuccessAt: NOW,
        lastRunCount: 1,
        status,
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown status', () => {
    expect(
      sourceStatusSchema.safeParse({
        source: 'adzuna',
        lastSuccessAt: NOW,
        lastRunCount: 1,
        status: 'probably fine',
      }).success,
    ).toBe(false);
  });
});

describe('savedStateSchema', () => {
  it.each([...SAVED_STATUSES])('accepts the %s status', (status) => {
    expect(
      savedStateSchema.safeParse({ postingId: 'adzuna:1', status, note: null, updatedAt: NOW })
        .success,
    ).toBe(true);
  });

  it('accepts a note', () => {
    expect(
      savedStateSchema.safeParse({
        postingId: 'adzuna:1',
        status: 'applied',
        note: 'Referred by a friend',
        updatedAt: NOW,
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown status', () => {
    expect(
      savedStateSchema.safeParse({
        postingId: 'adzuna:1',
        status: 'maybe',
        note: null,
        updatedAt: NOW,
      }).success,
    ).toBe(false);
  });
});

describe('parseDocument', () => {
  const document = { contractVersion: 1, generatedAt: NOW, count: 0, postings: [] };

  it('returns the parsed document when it is valid and understood', () => {
    const result = parseDocument(postingsDocumentSchema, document);
    expect(result.ok).toBe(true);
    expect(result.ok && result.data.count).toBe(0);
  });

  it('refuses a document written under a newer contract', () => {
    const result = parseDocument(postingsDocumentSchema, {
      ...document,
      contractVersion: DATA_CONTRACT_VERSION + 1,
    });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/newer than this build/);
  });

  it('accepts a document written under an older contract', () => {
    expect(parseDocument(postingsDocumentSchema, { ...document, contractVersion: 1 }).ok).toBe(
      true,
    );
  });

  it('reports where an invalid document went wrong', () => {
    const result = parseDocument(postingsDocumentSchema, { ...document, count: -1 });
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/^invalid document at count:/);
  });

  it('reports a malformed document that is not even an object', () => {
    const result = parseDocument(postingsDocumentSchema, 'not json');
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toMatch(/^invalid document/);
  });
});

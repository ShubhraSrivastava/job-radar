// @ts-check

import { describe, expect, it } from 'vitest';

import {
  MAX_DESCRIPTION_LENGTH,
  MAX_PUBLISHED_DESCRIPTION_LENGTH,
  postingId,
  postingSchema,
  publishedPostingSchema,
  salarySchema,
  sourceSlugSchema,
} from './posting.js';

const NOW = '2026-12-21T08:00:00Z';

/** @param {Record<string, unknown>} [overrides] */
const validPosting = (overrides = {}) => ({
  id: 'adzuna:12345',
  source: 'adzuna',
  externalId: '12345',
  title: 'Senior Fullstack Engineer',
  company: 'Acme Technologies',
  location: 'Bengaluru, Karnataka, India',
  city: 'Bengaluru',
  remote: false,
  seniority: 'senior',
  salary: { min: 2_500_000, max: 3_500_000, currency: 'INR', period: 'year' },
  description: 'Build React and Node.js services on AWS.',
  skills: ['AWS', 'Node.js', 'React'],
  url: 'https://example.com/jobs/12345',
  postedAt: NOW,
  fetchedAt: NOW,
  expiresAt: 1_800_000_000,
  ...overrides,
});

describe('postingId', () => {
  it('builds the deterministic id the pipeline depends on', () => {
    expect(postingId('adzuna', '12345')).toBe('adzuna:12345');
    expect(postingId('greenhouse', 4_567_890)).toBe('greenhouse:4567890');
  });

  it('is stable across calls, which is what makes re-fetching idempotent', () => {
    expect(postingId('lever', 'abc-def')).toBe(postingId('lever', 'abc-def'));
  });
});

describe('sourceSlugSchema', () => {
  it.each(['adzuna', 'greenhouse', 'lever', 'hacker-news'])('accepts %s', (slug) => {
    expect(sourceSlugSchema.safeParse(slug).success).toBe(true);
  });

  it.each(['Adzuna', 'green house', 'lever_', '-lever', 'lever-', ''])('rejects %s', (slug) => {
    expect(sourceSlugSchema.safeParse(slug).success).toBe(false);
  });
});

describe('postingSchema', () => {
  it('accepts a well-formed posting', () => {
    expect(postingSchema.safeParse(validPosting()).success).toBe(true);
  });

  it('accepts the nullable fields as null', () => {
    const result = postingSchema.safeParse(
      validPosting({ city: null, remote: null, salary: null }),
    );
    expect(result.success).toBe(true);
  });

  it('accepts remote as true, false or null, and nothing else', () => {
    for (const remote of [true, false, null]) {
      expect(postingSchema.safeParse(validPosting({ remote })).success, String(remote)).toBe(true);
    }
    expect(postingSchema.safeParse(validPosting({ remote: 'yes' })).success).toBe(false);
  });

  it('rejects an id that disagrees with source and externalId', () => {
    const result = postingSchema.safeParse(validPosting({ id: 'adzuna:99999' }));
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['id']);
  });

  it('rejects an id with no source prefix', () => {
    expect(postingSchema.safeParse(validPosting({ id: '12345' })).success).toBe(false);
  });

  it.each([
    ['an unknown seniority', { seniority: 'wizard' }],
    ['a non-URL url', { url: 'not-a-url' }],
    ['a non-ISO postedAt', { postedAt: '21/12/2026' }],
    ['a date-only postedAt', { postedAt: '2026-12-21' }],
    ['an empty title', { title: '' }],
    ['an empty company', { company: '' }],
    ['a negative expiresAt', { expiresAt: -1 }],
    ['a fractional expiresAt', { expiresAt: 1.5 }],
    ['a missing expiresAt', { expiresAt: undefined }],
    ['a non-array skills', { skills: 'React' }],
    ['an empty string in skills', { skills: [''] }],
    ['a lowercase currency', { salary: { min: 1, max: 2, currency: 'inr', period: 'year' } }],
    ['an unknown period', { salary: { min: 1, max: 2, currency: 'INR', period: 'fortnight' } }],
  ])('rejects %s', (_label, overrides) => {
    expect(postingSchema.safeParse(validPosting(overrides)).success).toBe(false);
  });

  it('accepts an ISO instant with an explicit offset', () => {
    expect(
      postingSchema.safeParse(validPosting({ postedAt: '2026-12-21T13:30:00+05:30' })).success,
    ).toBe(true);
  });

  it('accepts a description at the limit and rejects one over it', () => {
    expect(
      postingSchema.safeParse(validPosting({ description: 'x'.repeat(MAX_DESCRIPTION_LENGTH) }))
        .success,
    ).toBe(true);
    expect(
      postingSchema.safeParse(validPosting({ description: 'x'.repeat(MAX_DESCRIPTION_LENGTH + 1) }))
        .success,
    ).toBe(false);
  });

  it('accepts an empty description, because some boards publish none', () => {
    expect(postingSchema.safeParse(validPosting({ description: '' })).success).toBe(true);
  });

  it('strips unknown keys rather than rejecting them, so newer data still reads', () => {
    const result = postingSchema.safeParse(validPosting({ futureField: 'added later' }));
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('futureField');
  });
});

describe('publishedPostingSchema', () => {
  it('holds descriptions to the shorter published limit', () => {
    const long = validPosting({ description: 'x'.repeat(MAX_PUBLISHED_DESCRIPTION_LENGTH + 1) });
    expect(publishedPostingSchema.safeParse(long).success).toBe(false);
    expect(postingSchema.safeParse(long).success).toBe(true);
  });

  it('accepts a description at exactly the published limit', () => {
    expect(
      publishedPostingSchema.safeParse(
        validPosting({ description: 'x'.repeat(MAX_PUBLISHED_DESCRIPTION_LENGTH) }),
      ).success,
    ).toBe(true);
  });

  it('applies the same id consistency rule', () => {
    expect(publishedPostingSchema.safeParse(validPosting({ id: 'adzuna:0' })).success).toBe(false);
  });
});

describe('salarySchema', () => {
  it('accepts a one-sided range', () => {
    expect(
      salarySchema.safeParse({ min: null, max: 3_000_000, currency: 'INR', period: 'year' })
        .success,
    ).toBe(true);
  });

  it('rejects a non-positive figure', () => {
    expect(
      salarySchema.safeParse({ min: 0, max: 1, currency: 'INR', period: 'year' }).success,
    ).toBe(false);
  });
});

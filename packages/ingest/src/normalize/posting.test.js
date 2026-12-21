// @ts-check

import { describe, expect, it } from 'vitest';

import { MAX_DESCRIPTION_LENGTH } from '@job-radar/core';

import { POSTING_TTL_DAYS, buildPosting, toInstant } from './posting.js';
import { FIXED_NOW } from '../../tests/helpers/fixtures.js';

/**
 * A minimal valid raw posting, with fields overridden per test.
 *
 * @param {Partial<import('./posting.js').RawPosting>} [overrides] - fields to replace
 * @returns {import('./posting.js').RawPosting} the raw posting
 */
function raw(overrides = {}) {
  return {
    source: 'greenhouse',
    externalId: 'databricks-123',
    title: 'Senior Software Engineer',
    company: 'Databricks',
    location: 'Bengaluru, India',
    description: 'Build services in Node.js on AWS. React on the front end.',
    url: 'https://boards.greenhouse.io/databricks/jobs/123',
    postedAt: '2026-12-15T08:00:00.000Z',
    ...overrides,
  };
}

describe('buildPosting', () => {
  it('produces a posting that satisfies the schema', () => {
    const posting = buildPosting(raw(), { now: FIXED_NOW });

    expect(posting).toMatchObject({
      id: 'greenhouse:databricks-123',
      source: 'greenhouse',
      externalId: 'databricks-123',
      title: 'Senior Software Engineer',
      company: 'Databricks',
      city: 'Bengaluru',
      seniority: 'senior',
      salary: null,
      descriptionTruncatedBySource: false,
    });
  });

  it('derives the id from source and externalId, so it can never disagree', () => {
    expect(
      buildPosting(raw({ source: 'lever', externalId: 'acme-xyz' }), { now: FIXED_NOW }).id,
    ).toBe('lever:acme-xyz');
  });

  it('stamps fetchedAt from the injected clock and expiresAt 90 days later', () => {
    const posting = buildPosting(raw(), { now: FIXED_NOW });

    expect(posting.fetchedAt).toBe('2026-12-20T10:00:00.000Z');
    expect(posting.expiresAt).toBe(
      Math.floor(FIXED_NOW.getTime() / 1000) + POSTING_TTL_DAYS * 86_400,
    );
  });

  it('extracts skills from the title as well as the description', () => {
    // Adzuna cuts descriptions at 500 characters, so for that source the title
    // is often where the stack is named.
    const posting = buildPosting(
      raw({ title: 'Senior Kubernetes Platform Engineer', description: 'Join our team.' }),
      { now: FIXED_NOW },
    );
    expect(posting.skills).toContain('Kubernetes');
  });

  it('reads skills out of the description', () => {
    const posting = buildPosting(raw(), { now: FIXED_NOW });
    expect(posting.skills).toEqual(expect.arrayContaining(['Node.js', 'AWS', 'React']));
  });

  it('prefers the source\u2019s own work mode over guessing from the text', () => {
    const posting = buildPosting(
      raw({ workModeHint: 'hybrid', description: 'This is a fully remote role.' }),
      { now: FIXED_NOW },
    );
    expect(posting.workMode).toBe('hybrid');
    expect(posting.remote).toBe(false);
  });

  it('falls back to reading the text when the source says nothing', () => {
    const posting = buildPosting(raw({ description: 'This is a fully remote role.' }), {
      now: FIXED_NOW,
    });
    expect(posting.workMode).toBe('remote');
    expect(posting.remote).toBe(true);
  });

  it('truncates an over-long description to the stored maximum', () => {
    const posting = buildPosting(raw({ description: 'word '.repeat(2000) }), { now: FIXED_NOW });
    expect(posting.description.length).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
  });

  it('still finds a skill that only appears past the stored maximum', () => {
    // Greenhouse adverts run well past 4000 characters and put the requirements
    // list near the end, so extracting from the truncated copy would drop exactly
    // the skills worth counting. The cap is about DynamoDB item size, not about
    // what the market is asking for.
    const description = `${'filler words here. '.repeat(400)} We use Kubernetes and Terraform.`;
    expect(description.length).toBeGreaterThan(MAX_DESCRIPTION_LENGTH);

    const posting = buildPosting(raw({ description }), { now: FIXED_NOW });

    expect(posting.description.length).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
    expect(posting.description).not.toContain('Kubernetes');
    expect(posting.skills).toEqual(expect.arrayContaining(['Kubernetes', 'Terraform']));
  });

  it('still reads the work mode from wording past the stored maximum', () => {
    const description = `${'filler words here. '.repeat(400)} This is a fully remote role.`;
    expect(buildPosting(raw({ description }), { now: FIXED_NOW }).workMode).toBe('remote');
  });

  it('still reads seniority from wording past the stored maximum', () => {
    const description = `${'filler words here. '.repeat(400)} We ask for 9+ years of experience.`;
    expect(
      buildPosting(raw({ title: 'Engineer', description }), { now: FIXED_NOW }).seniority,
    ).toBe('senior');
  });

  it('records when the source itself cut the description short', () => {
    expect(
      buildPosting(raw({ descriptionTruncatedBySource: true }), { now: FIXED_NOW })
        .descriptionTruncatedBySource,
    ).toBe(true);
  });

  it('leaves city null for a location it does not recognise', () => {
    expect(
      buildPosting(raw({ location: 'Reykjavik, Iceland' }), { now: FIXED_NOW }).city,
    ).toBeNull();
  });

  it('accepts an empty location', () => {
    const posting = buildPosting(raw({ location: '' }), { now: FIXED_NOW });
    expect(posting.location).toBe('');
    expect(posting.city).toBeNull();
  });

  it('keeps a quoted salary exactly as given, without converting the period', () => {
    const salary = {
      min: 2_800_000,
      max: 4_200_000,
      currency: 'INR',
      period: /** @type {const} */ ('year'),
    };
    expect(buildPosting(raw({ salary }), { now: FIXED_NOW }).salary).toEqual(salary);
  });

  it('throws a message naming the source, the id and the bad field', () => {
    expect(() => buildPosting(raw({ url: 'not-a-url' }), { now: FIXED_NOW })).toThrow(
      /greenhouse posting databricks-123 is not normalizable: url/,
    );
  });

  it('rejects an empty title rather than storing a nameless job', () => {
    expect(() => buildPosting(raw({ title: '   ' }), { now: FIXED_NOW })).toThrow(/title/);
  });

  it('rejects a postedAt that is not an instant with an offset', () => {
    expect(() => buildPosting(raw({ postedAt: '2026-12-15' }), { now: FIXED_NOW })).toThrow(
      /postedAt/,
    );
  });

  it('is deterministic: the same input twice gives the same posting', () => {
    expect(buildPosting(raw(), { now: FIXED_NOW })).toEqual(
      buildPosting(raw(), { now: FIXED_NOW }),
    );
  });
});

describe('toInstant', () => {
  it('returns null for nothing', () => {
    expect(toInstant(null)).toBeNull();
    expect(toInstant(undefined)).toBeNull();
    expect(toInstant('')).toBeNull();
  });

  it('converts epoch milliseconds, which is what Lever sends', () => {
    expect(toInstant(1_788_199_939_703)).toBe('2026-08-31T18:12:19.703Z');
  });

  it('converts an offset timestamp to UTC, which is what Greenhouse sends', () => {
    expect(toInstant('2026-11-09T23:33:51-05:00')).toBe('2026-11-10T04:33:51.000Z');
  });

  it('passes a Z timestamp through, which is what Adzuna sends', () => {
    expect(toInstant('2026-12-18T11:42:03Z')).toBe('2026-12-18T11:42:03.000Z');
  });

  it('returns null for an unparseable value rather than Invalid Date', () => {
    expect(toInstant('tomorrow')).toBeNull();
    expect(toInstant('not a date at all')).toBeNull();
  });
});

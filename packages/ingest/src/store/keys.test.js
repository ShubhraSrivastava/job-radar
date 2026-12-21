// @ts-check

import { describe, expect, it } from 'vitest';

import {
  POSTING_TTL_DAYS,
  SKILL_COUNT_TTL_DAYS,
  postingIdFromSavedKey,
  postingKey,
  postingPartition,
  savedStateKey,
  savedStatePartition,
  skillCountKey,
  skillCountPartition,
  sourceStateKey,
} from './keys.js';

describe('postingKey', () => {
  it('partitions by the posting day and sorts by source and id', () => {
    expect(
      postingKey({
        source: 'greenhouse',
        externalId: 'twilio-8258587',
        postedAt: '2026-12-18T11:42:03.000Z',
      }),
    ).toEqual({ PK: 'POSTING#2026-12-18', SK: 'greenhouse#twilio-8258587' });
  });

  it('uses UTC, so a posting cannot be filed under two days', () => {
    // 23:30 in Bengaluru is still the 18th in UTC; a local-time key would move it.
    expect(
      postingKey({ source: 'adzuna', externalId: '1', postedAt: '2026-12-18T23:30:00.000Z' }).PK,
    ).toBe('POSTING#2026-12-18');
    expect(
      postingKey({ source: 'adzuna', externalId: '1', postedAt: '2026-12-19T00:30:00.000Z' }).PK,
    ).toBe('POSTING#2026-12-19');
  });

  it('is stable: the same posting always lands in the same place', () => {
    const posting = { source: 'lever', externalId: 'acme-x', postedAt: '2026-12-18T11:42:03.000Z' };
    expect(postingKey(posting)).toEqual(postingKey(posting));
  });

  it('matches the partition helper the reader uses', () => {
    expect(
      postingKey({ source: 'adzuna', externalId: '1', postedAt: '2026-12-18T00:00:00.000Z' }).PK,
    ).toBe(postingPartition('2026-12-18'));
  });
});

describe('skillCountKey', () => {
  it('keys a count by skill and day', () => {
    expect(skillCountKey('Node.js', '2026-12-18')).toEqual({
      PK: 'SKILLCOUNT#Node.js',
      SK: '2026-12-18',
    });
  });

  it('matches the partition helper the reader uses', () => {
    expect(skillCountKey('React', '2026-12-18').PK).toBe(skillCountPartition('React'));
  });
});

describe('sourceStateKey', () => {
  it('gives each source one item', () => {
    expect(sourceStateKey('adzuna')).toEqual({ PK: 'SOURCE#adzuna', SK: 'STATE' });
  });
});

describe('savedStateKey', () => {
  it('puts every saved state in one partition', () => {
    expect(savedStateKey('adzuna:123')).toEqual({ PK: 'USER#me', SK: 'SAVED#adzuna:123' });
    expect(savedStateKey('adzuna:123').PK).toBe(savedStatePartition());
  });

  it('round-trips the posting id, colon and all', () => {
    for (const id of ['adzuna:123', 'greenhouse:twilio-8258587', 'lever:acme-uuid:with:colons']) {
      expect(postingIdFromSavedKey(savedStateKey(id).SK), id).toBe(id);
    }
  });
});

describe('the TTLs', () => {
  it('keeps skill counts longer than the postings they came from', () => {
    // Trends are meant to outlive the adverts: a 90-day posting window with a
    // 400-day count window is what lets the dashboard show a year of history.
    expect(SKILL_COUNT_TTL_DAYS).toBeGreaterThan(POSTING_TTL_DAYS);
  });

  it('matches DESIGN.md', () => {
    expect(POSTING_TTL_DAYS).toBe(90);
    expect(SKILL_COUNT_TTL_DAYS).toBe(400);
  });
});

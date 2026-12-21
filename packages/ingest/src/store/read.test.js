// @ts-check

import { describe, expect, it } from 'vitest';

import { readRecentPostings, readSkillCounts } from './read.js';
import { FIXED_NOW, recordingClient, samplePosting } from '../../tests/helpers/fixtures.js';
import { createMemoryTable } from '../local/memory-store.js';
import { putPostingIfNew } from './postings.js';
import { addSkillCounts } from './postings.js';

const tableName = 'JobRadar-test';

/**
 * Store some postings in a memory table.
 *
 * @param {import('@job-radar/core').Posting[]} postings - the postings
 * @returns {Promise<ReturnType<typeof createMemoryTable>>} the table
 */
async function tableWith(postings) {
  const documents = createMemoryTable();
  for (const posting of postings) {
    await putPostingIfNew(posting, { documents, tableName });
  }
  return documents;
}

describe('readRecentPostings', () => {
  it('returns nothing from an empty table', async () => {
    const documents = await tableWith([]);
    await expect(
      readRecentPostings({ days: 7, limit: 100, now: FIXED_NOW }, { documents, tableName }),
    ).resolves.toEqual([]);
  });

  it('reads postings across several days', async () => {
    const documents = await tableWith([
      samplePosting({ externalId: 'a', postedAt: '2026-12-18T10:00:00.000Z' }),
      samplePosting({ externalId: 'b', postedAt: '2026-12-19T10:00:00.000Z' }),
      samplePosting({ externalId: 'c', postedAt: '2026-12-20T09:00:00.000Z' }),
    ]);

    const postings = await readRecentPostings(
      { days: 7, limit: 100, now: FIXED_NOW },
      { documents, tableName },
    );
    expect(postings.map((posting) => posting.externalId)).toEqual(['c', 'b', 'a']);
  });

  it('strips the key attributes, which are not part of the contract', async () => {
    const documents = await tableWith([samplePosting({ postedAt: '2026-12-20T09:00:00.000Z' })]);

    const [posting] = await readRecentPostings(
      { days: 7, limit: 10, now: FIXED_NOW },
      { documents, tableName },
    );
    expect(posting).not.toHaveProperty('PK');
    expect(posting).not.toHaveProperty('SK');
    expect(posting).toHaveProperty('id', 'greenhouse:twilio-1');
  });

  it('leaves out postings older than the window', async () => {
    const documents = await tableWith([
      samplePosting({ externalId: 'recent', postedAt: '2026-12-19T10:00:00.000Z' }),
      samplePosting({ externalId: 'ancient', postedAt: '2026-06-01T10:00:00.000Z' }),
    ]);

    const postings = await readRecentPostings(
      { days: 7, limit: 100, now: FIXED_NOW },
      { documents, tableName },
    );
    expect(postings.map((posting) => posting.externalId)).toEqual(['recent']);
  });

  it('cuts the oldest postings when the limit bites, not an arbitrary slice', async () => {
    const documents = await tableWith([
      samplePosting({ externalId: 'oldest', postedAt: '2026-12-18T10:00:00.000Z' }),
      samplePosting({ externalId: 'middle', postedAt: '2026-12-19T10:00:00.000Z' }),
      samplePosting({ externalId: 'newest', postedAt: '2026-12-20T09:00:00.000Z' }),
    ]);

    const postings = await readRecentPostings(
      { days: 7, limit: 2, now: FIXED_NOW },
      { documents, tableName },
    );
    expect(postings.map((posting) => posting.externalId)).toEqual(['newest', 'middle']);
  });

  it('stops querying once the limit is reached', async () => {
    const documents = await tableWith([
      samplePosting({ externalId: 'a', postedAt: '2026-12-20T09:00:00.000Z' }),
    ]);
    const before = documents.calls.query;

    await readRecentPostings({ days: 90, limit: 1, now: FIXED_NOW }, { documents, tableName });

    // One Query for the newest day, then the limit is met; the other 89 days are
    // never touched.
    expect(documents.calls.query - before).toBe(1);
  });

  it('breaks ties on id, so the order is stable between runs', async () => {
    const documents = await tableWith([
      samplePosting({ source: 'lever', externalId: 'b', postedAt: '2026-12-20T09:00:00.000Z' }),
      samplePosting({ source: 'adzuna', externalId: 'a', postedAt: '2026-12-20T09:00:00.000Z' }),
    ]);

    const postings = await readRecentPostings(
      { days: 7, limit: 10, now: FIXED_NOW },
      { documents, tableName },
    );
    expect(postings.map((posting) => posting.id)).toEqual(['adzuna:a', 'lever:b']);
  });

  it('follows pagination within a day', async () => {
    const documents = recordingClient([
      {
        Items: [{ PK: 'POSTING#2026-12-20', SK: 'a#1', ...samplePosting({ externalId: '1' }) }],
        LastEvaluatedKey: { PK: 'POSTING#2026-12-20', SK: 'a#1' },
      },
      { Items: [{ PK: 'POSTING#2026-12-20', SK: 'a#2', ...samplePosting({ externalId: '2' }) }] },
    ]);

    const postings = await readRecentPostings(
      { days: 1, limit: 100, now: FIXED_NOW },
      { documents, tableName },
    );
    expect(postings).toHaveLength(2);
    expect(documents.inputs[1]?.ExclusiveStartKey).toEqual({ PK: 'POSTING#2026-12-20', SK: 'a#1' });
  });
});

describe('readSkillCounts', () => {
  it('returns an empty map for a skill nobody asked for', async () => {
    const documents = createMemoryTable();
    await expect(
      readSkillCounts(
        { skill: 'COBOL', from: '2026-12-01', to: '2026-12-20' },
        { documents, tableName },
      ),
    ).resolves.toEqual(new Map());
  });

  it('reads the counts in the window as a date-to-count map', async () => {
    const documents = createMemoryTable();
    await addSkillCounts(
      [
        { skill: 'React', dateKey: '2026-12-18', count: 3 },
        { skill: 'React', dateKey: '2026-12-19', count: 5 },
      ],
      { documents, tableName, now: FIXED_NOW },
    );

    await expect(
      readSkillCounts(
        { skill: 'React', from: '2026-12-01', to: '2026-12-20' },
        { documents, tableName },
      ),
    ).resolves.toEqual(
      new Map([
        ['2026-12-18', 3],
        ['2026-12-19', 5],
      ]),
    );
  });

  it('excludes days outside the window', async () => {
    const documents = createMemoryTable();
    await addSkillCounts(
      [
        { skill: 'React', dateKey: '2026-11-01', count: 9 },
        { skill: 'React', dateKey: '2026-12-18', count: 3 },
      ],
      { documents, tableName, now: FIXED_NOW },
    );

    const counts = await readSkillCounts(
      { skill: 'React', from: '2026-12-01', to: '2026-12-20' },
      { documents, tableName },
    );
    expect([...counts.keys()]).toEqual(['2026-12-18']);
  });

  it('does not confuse one skill with another in the same window', async () => {
    const documents = createMemoryTable();
    await addSkillCounts(
      [
        { skill: 'Java', dateKey: '2026-12-18', count: 2 },
        { skill: 'JavaScript', dateKey: '2026-12-18', count: 7 },
      ],
      { documents, tableName, now: FIXED_NOW },
    );

    await expect(
      readSkillCounts(
        { skill: 'Java', from: '2026-12-01', to: '2026-12-20' },
        { documents, tableName },
      ),
    ).resolves.toEqual(new Map([['2026-12-18', 2]]));
  });

  it('ignores a zero or negative count rather than publishing it as a point', async () => {
    const documents = recordingClient([
      {
        Items: [
          { SK: '2026-12-18', count: 0 },
          { SK: '2026-12-19', count: 4 },
        ],
      },
    ]);

    await expect(
      readSkillCounts(
        { skill: 'React', from: '2026-12-01', to: '2026-12-20' },
        { documents, tableName },
      ),
    ).resolves.toEqual(new Map([['2026-12-19', 4]]));
  });
});

// @ts-check

import { describe, expect, it } from 'vitest';

import {
  addSkillCounts,
  isConditionalCheckFailure,
  putPostingIfNew,
  savePostings,
  tallySkills,
} from './postings.js';
import { SKILL_COUNT_TTL_DAYS } from './keys.js';
import {
  FIXED_NOW,
  conditionalCheckFailed,
  recordingClient,
  samplePosting,
} from '../../tests/helpers/fixtures.js';
import { createMemoryTable } from '../local/memory-store.js';

const tableName = 'JobRadar-test';

describe('putPostingIfNew', () => {
  it('writes the posting under its key, with the key attributes alongside it', async () => {
    const documents = recordingClient();
    await putPostingIfNew(samplePosting(), { documents, tableName });

    expect(documents.inputs[0]).toMatchObject({
      TableName: tableName,
      Item: expect.objectContaining({
        PK: 'POSTING#2026-12-18',
        SK: 'greenhouse#twilio-1',
        id: 'greenhouse:twilio-1',
      }),
    });
  });

  it('carries the condition that makes the whole pipeline idempotent', async () => {
    const documents = recordingClient();
    await putPostingIfNew(samplePosting(), { documents, tableName });

    expect(documents.inputs[0]?.ConditionExpression).toBe('attribute_not_exists(PK)');
  });

  it('reports true when it inserted', async () => {
    const documents = recordingClient();
    await expect(putPostingIfNew(samplePosting(), { documents, tableName })).resolves.toBe(true);
  });

  it('reports false, not an error, when the posting is already there', async () => {
    const documents = recordingClient([conditionalCheckFailed()]);
    await expect(putPostingIfNew(samplePosting(), { documents, tableName })).resolves.toBe(false);
  });

  it('rethrows anything that is not the condition failing', async () => {
    const throttled = new Error('Rate exceeded');
    throttled.name = 'ProvisionedThroughputExceededException';
    const documents = recordingClient([throttled]);

    await expect(putPostingIfNew(samplePosting(), { documents, tableName })).rejects.toThrow(
      /Rate exceeded/,
    );
  });
});

describe('isConditionalCheckFailure', () => {
  it('recognises the SDK error by name', () => {
    expect(isConditionalCheckFailure(conditionalCheckFailed())).toBe(true);
  });

  it('does not mistake anything else for it', () => {
    expect(isConditionalCheckFailure(new Error('boom'))).toBe(false);
    expect(isConditionalCheckFailure(null)).toBe(false);
    expect(isConditionalCheckFailure('ConditionalCheckFailedException')).toBe(false);
  });
});

describe('tallySkills', () => {
  it('counts one posting once per skill', () => {
    const tallies = tallySkills([samplePosting({ skills: ['React', 'AWS'] })]);

    expect(tallies).toEqual(
      expect.arrayContaining([
        { skill: 'React', dateKey: '2026-12-18', count: 1 },
        { skill: 'AWS', dateKey: '2026-12-18', count: 1 },
      ]),
    );
  });

  it('adds up postings that share a skill and a day', () => {
    const tallies = tallySkills([
      samplePosting({ externalId: 'a', skills: ['React'] }),
      samplePosting({ externalId: 'b', skills: ['React'] }),
      samplePosting({ externalId: 'c', skills: ['React'] }),
    ]);

    expect(tallies).toEqual([{ skill: 'React', dateKey: '2026-12-18', count: 3 }]);
  });

  it('keeps days apart', () => {
    const tallies = tallySkills([
      samplePosting({ externalId: 'a', skills: ['React'], postedAt: '2026-12-18T00:00:00.000Z' }),
      samplePosting({ externalId: 'b', skills: ['React'], postedAt: '2026-12-19T00:00:00.000Z' }),
    ]);

    expect(tallies).toEqual([
      { skill: 'React', dateKey: '2026-12-18', count: 1 },
      { skill: 'React', dateKey: '2026-12-19', count: 1 },
    ]);
  });

  it('keeps skills apart even when one name contains another', () => {
    const tallies = tallySkills([samplePosting({ skills: ['Java', 'JavaScript'] })]);
    expect(tallies.map((tally) => tally.skill).sort()).toEqual(['Java', 'JavaScript']);
  });

  it('turns a batch into far fewer writes than there are skill mentions', () => {
    // This is the point of tallying: one ADD per skill per posting would be
    // 300 writes here, and roughly $0.75 a month at full volume.
    const postings = Array.from({ length: 100 }, (_, index) =>
      samplePosting({ externalId: `job-${index}`, skills: ['React', 'AWS', 'Node.js'] }),
    );

    expect(tallySkills(postings)).toHaveLength(3);
  });

  it('returns nothing for no postings', () => {
    expect(tallySkills([])).toEqual([]);
  });

  it('returns nothing for postings with no skills', () => {
    expect(tallySkills([samplePosting({ skills: [] })])).toEqual([]);
  });
});

describe('addSkillCounts', () => {
  it('uses an atomic ADD, so two workers cannot lose a count between them', async () => {
    const documents = recordingClient();
    await addSkillCounts([{ skill: 'React', dateKey: '2026-12-18', count: 4 }], {
      documents,
      tableName,
      now: FIXED_NOW,
    });

    const input = documents.inputs[0];
    expect(input?.UpdateExpression).toContain('ADD #count :count');
    expect(input?.ExpressionAttributeValues?.[':count']).toBe(4);
    expect(input?.Key).toEqual({ PK: 'SKILLCOUNT#React', SK: '2026-12-18' });
  });

  it('sets the TTL from the run, not from the posting date', async () => {
    // A count for an old posting discovered today should still be kept for the
    // full window, so the clock that matters is the run's.
    const documents = recordingClient();
    await addSkillCounts([{ skill: 'React', dateKey: '2026-01-01', count: 1 }], {
      documents,
      tableName,
      now: FIXED_NOW,
    });

    expect(documents.inputs[0]?.ExpressionAttributeValues?.[':expiresAt']).toBe(
      Math.floor(FIXED_NOW.getTime() / 1000) + SKILL_COUNT_TTL_DAYS * 86_400,
    );
  });

  it('writes nothing for an empty tally', async () => {
    const documents = recordingClient();
    await expect(addSkillCounts([], { documents, tableName, now: FIXED_NOW })).resolves.toBe(0);
    expect(documents.commands).toHaveLength(0);
  });
});

describe('savePostings', () => {
  it('reports what it inserted and what was already there', async () => {
    const documents = createMemoryTable();
    const postings = [samplePosting({ externalId: 'a' }), samplePosting({ externalId: 'b' })];

    const first = await savePostings(postings, { documents, tableName, now: FIXED_NOW });
    expect(first).toMatchObject({ inserted: 2, existing: 0 });

    const second = await savePostings(postings, { documents, tableName, now: FIXED_NOW });
    expect(second).toMatchObject({ inserted: 0, existing: 2 });
  });

  it('counts the skills of new postings only', async () => {
    const documents = createMemoryTable();
    const postings = [samplePosting({ externalId: 'a', skills: ['React'] })];

    await savePostings(postings, { documents, tableName, now: FIXED_NOW });
    expect(documents.items.get('SKILLCOUNT#React\u00002026-12-18')?.count).toBe(1);

    // The re-run is the case that matters: SQS delivers at least once, so a
    // repeated batch is normal operation and must not inflate the counts.
    await savePostings(postings, { documents, tableName, now: FIXED_NOW });
    expect(documents.items.get('SKILLCOUNT#React\u00002026-12-18')?.count).toBe(1);
  });

  it('counts a genuinely new posting on a day that already has counts', async () => {
    const documents = createMemoryTable();

    await savePostings([samplePosting({ externalId: 'a', skills: ['React'] })], {
      documents,
      tableName,
      now: FIXED_NOW,
    });
    await savePostings([samplePosting({ externalId: 'b', skills: ['React'] })], {
      documents,
      tableName,
      now: FIXED_NOW,
    });

    expect(documents.items.get('SKILLCOUNT#React\u00002026-12-18')?.count).toBe(2);
  });

  it('KNOWN LIMITATION: loses skill counts if a counter write fails mid-batch', async () => {
    // Demonstrated rather than described, so it cannot quietly stop being true.
    //
    // Postings are inserted first, then their skills are counted. If a counter
    // write fails partway — a DynamoDB throttle that outlasts the SDK's own
    // retries — the postings are already stored, so the SQS retry sees them as
    // existing and counts nothing. The counts written before the failure stand;
    // the rest are lost for good.
    //
    // Accepted for now: it needs a persistent DynamoDB fault in the middle of one
    // source's batch, and the consequence is that some skills read low for one
    // day. Closing it means marking each posting as counted and re-reading the
    // ones that are not, which changes the `fetchedAt` and `expiresAt` semantics
    // DESIGN.md pins down — a decision to take deliberately, not in passing.
    const table = createMemoryTable();
    let updates = 0;
    const flaky = {
      ...table,
      send: async (/** @type {any} */ command) => {
        if (command.constructor.name === 'UpdateCommand' && (updates += 1) === 3) {
          throw new Error('throttled');
        }
        return table.send(command);
      },
    };

    const postings = [
      samplePosting({ externalId: 'a', skills: ['React', 'AWS'] }),
      samplePosting({ externalId: 'b', skills: ['Node.js', 'Go'] }),
    ];

    await expect(
      savePostings(postings, { documents: flaky, tableName, now: FIXED_NOW }),
    ).rejects.toThrow(/throttled/);

    // Both postings are stored; two of the four counts made it.
    expect(table.items.get('POSTING#2026-12-18\u0000greenhouse#a')).toBeDefined();
    expect(table.items.get('SKILLCOUNT#React\u00002026-12-18')?.count).toBe(1);
    expect(table.items.get('SKILLCOUNT#Go\u00002026-12-18')).toBeUndefined();

    // The retry finds the postings already there and counts nothing, so the two
    // missing counts stay missing.
    const retry = await savePostings(postings, { documents: table, tableName, now: FIXED_NOW });
    expect(retry).toMatchObject({ inserted: 0, existing: 2, counterWrites: 0 });
    expect(table.items.get('SKILLCOUNT#Go\u00002026-12-18')).toBeUndefined();
  });

  it('does nothing at all for an empty batch', async () => {
    const documents = createMemoryTable();
    await expect(savePostings([], { documents, tableName, now: FIXED_NOW })).resolves.toEqual({
      inserted: 0,
      existing: 0,
      counterWrites: 0,
    });
    expect(documents.items.size).toBe(0);
  });
});

// @ts-check

import { describe, expect, it } from 'vitest';

import { deleteSavedState, listSavedStates, putSavedState } from './saved.js';
import { FIXED_NOW, recordingClient } from '../../tests/helpers/fixtures.js';
import { createMemoryTable } from '../local/memory-store.js';

const tableName = 'JobRadar-test';

describe('putSavedState', () => {
  it('stores the state under the posting id', async () => {
    const documents = createMemoryTable();
    const state = await putSavedState(
      { postingId: 'adzuna:123', status: 'applied', note: 'referred by Asha', now: FIXED_NOW },
      { documents, tableName },
    );

    expect(state).toEqual({
      postingId: 'adzuna:123',
      status: 'applied',
      note: 'referred by Asha',
      updatedAt: '2026-12-20T10:00:00.000Z',
    });
    expect(documents.items.get('USER#me\u0000SAVED#adzuna:123')).toMatchObject({
      status: 'applied',
    });
  });

  it('defaults the note to null rather than leaving it absent', async () => {
    const documents = createMemoryTable();
    const state = await putSavedState(
      { postingId: 'adzuna:123', status: 'saved', now: FIXED_NOW },
      { documents, tableName },
    );
    expect(state.note).toBeNull();
  });

  it('overwrites an earlier decision', async () => {
    const documents = createMemoryTable();
    await putSavedState(
      { postingId: 'a:1', status: 'saved', now: FIXED_NOW },
      { documents, tableName },
    );
    await putSavedState(
      { postingId: 'a:1', status: 'applied', now: FIXED_NOW },
      { documents, tableName },
    );

    const saved = await listSavedStates({ documents, tableName });
    expect(saved).toHaveLength(1);
    expect(saved[0]?.status).toBe('applied');
  });

  it('refuses a status that is not one of the three', async () => {
    const documents = createMemoryTable();
    await expect(
      putSavedState(
        { postingId: 'a:1', status: /** @type {any} */ ('maybe'), now: FIXED_NOW },
        { documents, tableName },
      ),
    ).rejects.toThrow(/status must be one of/);
    expect(documents.items.size).toBe(0);
  });
});

describe('listSavedStates', () => {
  it('returns nothing when nothing is saved', async () => {
    const documents = createMemoryTable();
    await expect(listSavedStates({ documents, tableName })).resolves.toEqual([]);
  });

  it('returns the newest decision first', async () => {
    const documents = createMemoryTable();
    await putSavedState(
      { postingId: 'a:1', status: 'saved', now: new Date('2026-12-18T10:00:00Z') },
      { documents, tableName },
    );
    await putSavedState(
      { postingId: 'a:2', status: 'applied', now: new Date('2026-12-20T10:00:00Z') },
      { documents, tableName },
    );

    const saved = await listSavedStates({ documents, tableName });
    expect(saved.map((state) => state.postingId)).toEqual(['a:2', 'a:1']);
  });

  it('follows pagination rather than returning the first page', async () => {
    const documents = recordingClient([
      {
        Items: [
          { SK: 'SAVED#a:1', status: 'saved', note: null, updatedAt: '2026-12-18T10:00:00.000Z' },
        ],
        LastEvaluatedKey: { PK: 'USER#me', SK: 'SAVED#a:1' },
      },
      {
        Items: [
          { SK: 'SAVED#a:2', status: 'applied', note: null, updatedAt: '2026-12-19T10:00:00.000Z' },
        ],
      },
    ]);

    const saved = await listSavedStates({ documents, tableName });
    expect(saved).toHaveLength(2);
    expect(documents.commands).toHaveLength(2);
    expect(documents.inputs[1]?.ExclusiveStartKey).toEqual({ PK: 'USER#me', SK: 'SAVED#a:1' });
  });

  it('recovers the posting id from the sort key when the attribute is missing', async () => {
    const documents = recordingClient([
      {
        Items: [
          {
            SK: 'SAVED#greenhouse:twilio-1',
            status: 'saved',
            updatedAt: '2026-12-18T10:00:00.000Z',
          },
        ],
      },
    ]);

    const saved = await listSavedStates({ documents, tableName });
    expect(saved[0]?.postingId).toBe('greenhouse:twilio-1');
  });

  it('asks only for the saved partition, not for the whole table', async () => {
    const documents = recordingClient([{ Items: [] }]);
    await listSavedStates({ documents, tableName });

    expect(documents.inputs[0]).toMatchObject({
      KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :prefix)',
      ExpressionAttributeValues: { ':pk': 'USER#me', ':prefix': 'SAVED#' },
    });
  });
});

describe('deleteSavedState', () => {
  it('removes the state, so "no decision" is the absence of an item', async () => {
    const documents = createMemoryTable();
    await putSavedState(
      { postingId: 'a:1', status: 'saved', now: FIXED_NOW },
      { documents, tableName },
    );
    await deleteSavedState('a:1', { documents, tableName });

    await expect(listSavedStates({ documents, tableName })).resolves.toEqual([]);
  });

  it('is a no-op for a posting with no state', async () => {
    const documents = createMemoryTable();
    await expect(deleteSavedState('a:1', { documents, tableName })).resolves.toBeUndefined();
  });
});

describe('posting id validation at the store', () => {
  // The API handler checks this too. This layer is what turns an id into a sort
  // key, so it does not rely on the caller in front of it being the right one.
  const bad = ['../../etc/passwd', 'A'.repeat(5000), ' ', '12345', 'greenhouse:', ''];

  for (const postingId of bad) {
    it(`refuses to store ${JSON.stringify(postingId.slice(0, 20))}`, async () => {
      const documents = createMemoryTable();
      await expect(
        putSavedState(
          { postingId, status: 'saved', now: FIXED_NOW },
          { documents, tableName: 'JobRadar-test' },
        ),
      ).rejects.toThrow(/<source>:<externalId>/);
      expect([...documents.items.keys()]).toHaveLength(0);
    });

    it(`refuses to delete ${JSON.stringify(postingId.slice(0, 20))}`, async () => {
      const documents = createMemoryTable();
      await expect(
        deleteSavedState(postingId, { documents, tableName: 'JobRadar-test' }),
      ).rejects.toThrow(/<source>:<externalId>/);
    });
  }

  it('still stores a well-formed id', async () => {
    const documents = createMemoryTable();
    const state = await putSavedState(
      {
        postingId: 'lever:ad208490-4052-4f91-a57e-433f2d1e484b',
        status: 'applied',
        now: FIXED_NOW,
      },
      { documents, tableName: 'JobRadar-test' },
    );
    expect(state.status).toBe('applied');
  });
});

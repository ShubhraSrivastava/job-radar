// @ts-check

import { describe, expect, it } from 'vitest';

import { readSourceState, recordFailure, recordSuccess } from './source-state.js';
import { FIXED_NOW, recordingClient } from '../../tests/helpers/fixtures.js';
import { createMemoryTable } from '../local/memory-store.js';

const tableName = 'JobRadar-test';

describe('readSourceState', () => {
  it('returns null for a source that has never run', async () => {
    const documents = recordingClient([{}]);
    await expect(readSourceState('adzuna', { documents, tableName })).resolves.toBeNull();
  });

  it('reads the stored state', async () => {
    const documents = recordingClient([
      {
        Item: {
          lastSuccessAt: '2026-12-20T10:00:00.000Z',
          lastAttemptAt: '2026-12-20T10:00:00.000Z',
          lastRunCount: 42,
          lastError: null,
        },
      },
    ]);

    await expect(readSourceState('adzuna', { documents, tableName })).resolves.toEqual({
      source: 'adzuna',
      lastSuccessAt: '2026-12-20T10:00:00.000Z',
      lastAttemptAt: '2026-12-20T10:00:00.000Z',
      lastRunCount: 42,
      lastError: null,
      lastFailedRequests: 0,
    });
  });

  it('fills in defaults for an item written by an older version', async () => {
    const documents = recordingClient([{ Item: { source: 'adzuna' } }]);

    await expect(readSourceState('adzuna', { documents, tableName })).resolves.toEqual({
      source: 'adzuna',
      lastSuccessAt: null,
      lastAttemptAt: null,
      lastRunCount: 0,
      lastError: null,
      lastFailedRequests: 0,
    });
  });
});

describe('recordSuccess', () => {
  it('stores the time and the count', async () => {
    const documents = createMemoryTable();
    await recordSuccess({ source: 'adzuna', count: 7, now: FIXED_NOW }, { documents, tableName });

    await expect(readSourceState('adzuna', { documents, tableName })).resolves.toMatchObject({
      lastSuccessAt: '2026-12-20T10:00:00.000Z',
      lastRunCount: 7,
      lastError: null,
    });
  });

  it('clears a previous error, so a fixed source stops reporting a fault', async () => {
    const documents = createMemoryTable();

    await recordFailure(
      { source: 'adzuna', error: 'HTTP 410: Authorisation failed', now: FIXED_NOW },
      { documents, tableName },
    );
    await recordSuccess({ source: 'adzuna', count: 3, now: FIXED_NOW }, { documents, tableName });

    await expect(readSourceState('adzuna', { documents, tableName })).resolves.toMatchObject({
      lastError: null,
      lastRunCount: 3,
    });
  });
});

describe('recordFailure', () => {
  it('records the error against a source that has never succeeded', async () => {
    const documents = createMemoryTable();
    await recordFailure(
      { source: 'lever', error: 'HTTP 404', now: FIXED_NOW },
      { documents, tableName },
    );

    await expect(readSourceState('lever', { documents, tableName })).resolves.toMatchObject({
      lastSuccessAt: null,
      lastRunCount: 0,
      lastError: 'HTTP 404',
    });
  });

  it('keeps the last good run intact', async () => {
    // DESIGN.md: a failing source keeps its last good data and is marked stale,
    // so the publisher has to be able to say when that data was from.
    const documents = createMemoryTable();
    const earlier = new Date('2026-12-19T10:00:00.000Z');

    await recordSuccess({ source: 'adzuna', count: 12, now: earlier }, { documents, tableName });
    await recordFailure(
      { source: 'adzuna', error: 'connection reset', now: FIXED_NOW },
      { documents, tableName },
    );

    await expect(readSourceState('adzuna', { documents, tableName })).resolves.toEqual({
      source: 'adzuna',
      lastSuccessAt: '2026-12-19T10:00:00.000Z',
      lastAttemptAt: '2026-12-20T10:00:00.000Z',
      lastRunCount: 12,
      lastError: 'connection reset',
      lastFailedRequests: 0,
    });
  });

  it('records the newest attempt when it fails twice running', async () => {
    const documents = createMemoryTable();
    await recordFailure(
      { source: 'adzuna', error: 'first', now: new Date('2026-12-19T10:00:00Z') },
      { documents, tableName },
    );
    await recordFailure(
      { source: 'adzuna', error: 'second', now: FIXED_NOW },
      { documents, tableName },
    );

    await expect(readSourceState('adzuna', { documents, tableName })).resolves.toMatchObject({
      lastError: 'second',
      lastAttemptAt: '2026-12-20T10:00:00.000Z',
    });
  });
});

describe('tolerated endpoint failures', () => {
  it('stores the count from a successful run', async () => {
    // A Greenhouse source of seven boards can succeed with one board dead; this
    // is what lets meta.json say "working, but not whole".
    const documents = createMemoryTable();
    await recordSuccess(
      { source: 'greenhouse', count: 40, failedRequests: 1, now: FIXED_NOW },
      { documents, tableName },
    );

    await expect(readSourceState('greenhouse', { documents, tableName })).resolves.toMatchObject({
      lastFailedRequests: 1,
    });
  });

  it('defaults to zero when the caller does not say', async () => {
    const documents = createMemoryTable();
    await recordSuccess({ source: 'adzuna', count: 3, now: FIXED_NOW }, { documents, tableName });

    await expect(readSourceState('adzuna', { documents, tableName })).resolves.toMatchObject({
      lastFailedRequests: 0,
    });
  });

  it('clears the count once every endpoint answers again', async () => {
    const documents = createMemoryTable();
    await recordSuccess(
      { source: 'greenhouse', count: 40, failedRequests: 2, now: FIXED_NOW },
      { documents, tableName },
    );
    await recordSuccess(
      { source: 'greenhouse', count: 44, failedRequests: 0, now: FIXED_NOW },
      { documents, tableName },
    );

    await expect(readSourceState('greenhouse', { documents, tableName })).resolves.toMatchObject({
      lastFailedRequests: 0,
    });
  });

  it('preserves the count through a later failure', async () => {
    const documents = createMemoryTable();
    await recordSuccess(
      { source: 'greenhouse', count: 40, failedRequests: 1, now: FIXED_NOW },
      { documents, tableName },
    );
    await recordFailure(
      { source: 'greenhouse', error: 'connection reset', now: FIXED_NOW },
      { documents, tableName },
    );

    await expect(readSourceState('greenhouse', { documents, tableName })).resolves.toMatchObject({
      lastRunCount: 40,
      lastFailedRequests: 1,
    });
  });
});

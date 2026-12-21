// @ts-check

import { describe, expect, it } from 'vitest';

import { parseSourcesConfig } from '../../src/config/sources-schema.js';
import { publish, putDocument, readAllSkillCounts } from '../../src/handlers/publisher.js';
import { createMemoryBucket, createMemoryTable } from '../../src/local/memory-store.js';
import { addSkillCounts, savePostings } from '../../src/store/postings.js';
import { recordFailure, recordSuccess } from '../../src/store/source-state.js';
import { FIXED_NOW, recordingClient, samplePosting } from '../helpers/fixtures.js';

const tableName = 'JobRadar-test';
const bucket = 'job-radar-site';

/**
 * @returns {{ info: (e: Record<string, unknown>) => void, warn: (e: Record<string, unknown>) => void, error: (e: Record<string, unknown>) => void, events: Record<string, unknown>[] }} a recording logger
 */
function logger() {
  /** @type {Record<string, unknown>[]} */
  const events = [];
  const push = (/** @type {Record<string, unknown>} */ event) => {
    events.push(event);
  };
  return { events, info: push, warn: push, error: push };
}

const config = () =>
  parseSourcesConfig({
    version: 1,
    sources: [
      { source: 'adzuna', queries: [{ what: 'react developer' }] },
      { source: 'greenhouse', boards: [] },
    ],
  });

/**
 * @param {Record<string, unknown>} [overrides] - dependency overrides
 * @returns {Promise<{ result: import('../../src/handlers/publisher.js').PublishResult, bucket: ReturnType<typeof createMemoryBucket>, documents: ReturnType<typeof createMemoryTable> }>} the outcome
 */
async function run(overrides = {}) {
  const { documents: given, ...rest } = overrides;
  const documents = /** @type {any} */ (given) ?? createMemoryTable();
  const s3 = createMemoryBucket();

  const result = await publish({
    tableName,
    bucket,
    config: config(),
    windowDays: 90,
    postingLimit: 2000,
    now: FIXED_NOW,
    logger: logger(),
    ...rest,
    documents,
    s3,
  });
  return { result, bucket: s3, documents };
}

describe('putDocument', () => {
  it('writes JSON with a content type and a short cache life', () => {
    const s3 = recordingClient();
    return putDocument('data/meta.json', { ok: true }, { s3, bucket }).then(() => {
      expect(s3.inputs[0]).toMatchObject({
        Bucket: bucket,
        Key: 'data/meta.json',
        Body: '{"ok":true}',
        ContentType: 'application/json',
        CacheControl: 'public, max-age=300',
      });
    });
  });

  it('reports the byte count', async () => {
    const s3 = recordingClient();
    await expect(putDocument('k', { a: 1 }, { s3, bucket })).resolves.toBe(7);
  });
});

describe('readAllSkillCounts', () => {
  it('returns only the skills with counts in the window', async () => {
    const documents = createMemoryTable();
    await addSkillCounts([{ skill: 'React', dateKey: '2026-12-18', count: 3 }], {
      documents,
      tableName,
      now: FIXED_NOW,
    });

    const counts = await readAllSkillCounts(
      { windowDays: 7, now: FIXED_NOW },
      { documents, tableName },
    );
    expect([...counts.keys()]).toEqual(['React']);
  });

  it('queries every skill in the dictionary and no more', async () => {
    // The dictionary is the complete set of names that can ever have been
    // counted, so there is nothing to discover and no scan to run.
    const documents = createMemoryTable();
    await readAllSkillCounts({ windowDays: 7, now: FIXED_NOW }, { documents, tableName });

    const { allSkills } = await import('@job-radar/core');
    expect(documents.calls.query).toBe(allSkills().length);
  });
});

describe('publish', () => {
  it('writes all three documents under data/', async () => {
    const { bucket: written } = await run();
    expect([...written.objects.keys()].sort()).toEqual([
      'data/meta.json',
      'data/postings.json',
      'data/trends.json',
    ]);
  });

  it('publishes the stored postings', async () => {
    const documents = createMemoryTable();
    await savePostings(
      [
        samplePosting({ externalId: 'a', postedAt: '2026-12-19T10:00:00.000Z' }),
        samplePosting({ externalId: 'b', postedAt: '2026-12-20T09:00:00.000Z' }),
      ],
      { documents, tableName, now: FIXED_NOW },
    );

    const { result, bucket: written } = await run({ documents });
    expect(result.postings).toBe(2);

    const document = JSON.parse(/** @type {string} */ (written.objects.get('data/postings.json')));
    expect(document.count).toBe(2);
    expect(document.postings[0].externalId).toBe('b');
  });

  it('builds trends from the counters, not from the postings it just read', async () => {
    // Postings expire after 90 days and counts after 400, which is the whole
    // reason the counters exist as separate items.
    const documents = createMemoryTable();
    await addSkillCounts([{ skill: 'Kubernetes', dateKey: '2026-10-01', count: 6 }], {
      documents,
      tableName,
      now: FIXED_NOW,
    });

    const { bucket: written } = await run({ documents });
    const document = JSON.parse(/** @type {string} */ (written.objects.get('data/trends.json')));

    expect(document.skills).toHaveLength(1);
    expect(document.skills[0]).toMatchObject({ skill: 'Kubernetes', total: 6 });
  });

  it('reports a configured source that has never run as failed', async () => {
    const { bucket: written } = await run();
    const document = JSON.parse(/** @type {string} */ (written.objects.get('data/meta.json')));

    expect(document.sources).toEqual([
      { source: 'adzuna', lastSuccessAt: null, lastRunCount: 0, status: 'failed' },
      { source: 'greenhouse', lastSuccessAt: null, lastRunCount: 0, status: 'failed' },
    ]);
  });

  it('reports a source that succeeded then failed as stale', async () => {
    const documents = createMemoryTable();
    await recordSuccess(
      { source: 'adzuna', count: 12, now: new Date('2026-12-19T10:00:00Z') },
      { documents, tableName },
    );
    await recordFailure(
      { source: 'adzuna', error: 'HTTP 410', now: FIXED_NOW },
      { documents, tableName },
    );

    const { bucket: written } = await run({ documents });
    const document = JSON.parse(/** @type {string} */ (written.objects.get('data/meta.json')));

    expect(document.sources[0]).toMatchObject({
      source: 'adzuna',
      status: 'stale',
      lastSuccessAt: '2026-12-19T10:00:00.000Z',
      lastRunCount: 12,
      error: 'HTTP 410',
    });
  });

  it('never touches the table, so re-running it is always safe', async () => {
    const documents = createMemoryTable();
    await savePostings([samplePosting({ postedAt: '2026-12-20T09:00:00.000Z' })], {
      documents,
      tableName,
      now: FIXED_NOW,
    });
    const before = {
      put: documents.calls.put,
      update: documents.calls.update,
      delete: documents.calls.delete,
    };

    await run({ documents });
    await run({ documents });

    expect({
      put: documents.calls.put,
      update: documents.calls.update,
      delete: documents.calls.delete,
    }).toEqual(before);
  });

  it('writes nothing at all when a document fails validation', async () => {
    // A half-published set — new postings beside yesterday's trends — is worse
    // than none, because the dashboard would render it without complaint.
    const documents = createMemoryTable();
    const broken = { ...samplePosting(), url: 'not-a-url' };
    await documents.send({
      constructor: { name: 'PutCommand' },
      input: { TableName: tableName, Item: { PK: 'POSTING#2026-12-20', SK: 'a#1', ...broken } },
    });

    const s3 = createMemoryBucket();
    await expect(
      publish({
        documents,
        s3,
        tableName,
        bucket,
        config: config(),
        windowDays: 90,
        postingLimit: 2000,
        now: FIXED_NOW,
        logger: logger(),
      }),
    ).rejects.toThrow(/postings\.json is invalid/);

    expect(s3.objects.size).toBe(0);
  });

  it('publishes an empty but valid set when nothing has been ingested', async () => {
    const { result, bucket: written } = await run();

    expect(result).toMatchObject({ postings: 0, skills: 0 });
    const document = JSON.parse(/** @type {string} */ (written.objects.get('data/postings.json')));
    expect(document).toMatchObject({ count: 0, postings: [] });
  });
});

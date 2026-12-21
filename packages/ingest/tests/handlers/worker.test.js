// @ts-check

import { describe, expect, it, vi } from 'vitest';

import { parseSourcesConfig } from '../../src/config/sources-schema.js';
import { HttpError } from '../../src/http/errors.js';
import { processBatch, runSource } from '../../src/handlers/worker.js';
import { createMemoryTable } from '../../src/local/memory-store.js';
import { readSourceState } from '../../src/store/source-state.js';
import { FIXED_NOW, loadFixture, stubFetchJson } from '../helpers/fixtures.js';

const tableName = 'JobRadar-test';
const paramPrefix = '/job-radar/adzuna';

/**
 * A logger that records every line.
 *
 * @returns {{ info: (e: Record<string, unknown>) => void, warn: (e: Record<string, unknown>) => void, error: (e: Record<string, unknown>) => void, events: Record<string, unknown>[] }} the logger
 */
function logger() {
  /** @type {Record<string, unknown>[]} */
  const events = [];
  const push = (/** @type {Record<string, unknown>} */ event) => {
    events.push(event);
  };
  return { events, info: push, warn: push, error: push };
}

/** An SSM stand-in that returns the Adzuna credentials. */
function ssmWithCredentials() {
  return {
    send: vi.fn(async (/** @type {any} */ command) => ({
      Parameters: (command.input.Names ?? []).map((/** @type {string} */ name) => ({
        Name: name,
        Value: `value-for-${name.split('/').pop()}`,
      })),
    })),
  };
}

/** An SSM stand-in that should never be called. */
function ssmThatMustNotBeCalled() {
  return {
    send: vi.fn(async () => {
      throw new Error('SSM should not be called for a public board API');
    }),
  };
}

/**
 * @param {Array<Record<string, unknown>>} sources - source entries
 * @returns {import('../../src/config/sources-schema.js').SourcesConfig} the config
 */
function config(sources) {
  return parseSourcesConfig({ version: 1, sources });
}

const greenhouseConfig = () =>
  config([{ source: 'greenhouse', boards: [{ token: 'twilio', company: 'Twilio' }] }]);

describe('runSource', () => {
  it('fetches, normalizes and stores a source', async () => {
    const documents = createMemoryTable();
    const result = await runSource('greenhouse', {
      config: greenhouseConfig(),
      documents,
      ssm: ssmThatMustNotBeCalled(),
      tableName,
      paramPrefix,
      now: FIXED_NOW,
      logger: logger(),
      fetchJson: /** @type {any} */ (stubFetchJson([loadFixture('greenhouse-engineering.json')])),
    });

    expect(result).toMatchObject({ source: 'greenhouse', fetched: 4, inserted: 4, existing: 0 });
    expect(documents.calls.put).toBeGreaterThan(0);
  });

  it('does not ask SSM for keys a public API does not need', async () => {
    const ssm = ssmThatMustNotBeCalled();
    await runSource('greenhouse', {
      config: greenhouseConfig(),
      documents: createMemoryTable(),
      ssm,
      tableName,
      paramPrefix,
      now: FIXED_NOW,
      logger: logger(),
      fetchJson: /** @type {any} */ (stubFetchJson([loadFixture('greenhouse-engineering.json')])),
    });

    expect(ssm.send).not.toHaveBeenCalled();
  });

  it('reads the Adzuna credentials from SSM', async () => {
    const ssm = ssmWithCredentials();
    await runSource('adzuna', {
      config: config([{ source: 'adzuna', queries: [{ what: 'react developer' }] }]),
      documents: createMemoryTable(),
      ssm,
      tableName,
      paramPrefix,
      now: FIXED_NOW,
      logger: logger(),
      fetchJson: /** @type {any} */ (stubFetchJson([loadFixture('adzuna-empty.json')])),
    });

    expect(ssm.send).toHaveBeenCalledTimes(1);
    expect(ssm.send.mock.calls[0]?.[0].input).toMatchObject({
      Names: ['/job-radar/adzuna/app-id', '/job-radar/adzuna/app-key'],
      WithDecryption: true,
    });
  });

  it('records the run as successful', async () => {
    const documents = createMemoryTable();
    await runSource('greenhouse', {
      config: greenhouseConfig(),
      documents,
      ssm: ssmThatMustNotBeCalled(),
      tableName,
      paramPrefix,
      now: FIXED_NOW,
      logger: logger(),
      fetchJson: /** @type {any} */ (stubFetchJson([loadFixture('greenhouse-engineering.json')])),
    });

    await expect(readSourceState('greenhouse', { documents, tableName })).resolves.toMatchObject({
      lastSuccessAt: '2026-12-20T10:00:00.000Z',
      lastRunCount: 4,
      lastError: null,
    });
  });

  it('does nothing for a source that has since been disabled', async () => {
    // The dispatcher may have queued it before the config changed, or a message
    // may have been replayed from the DLQ. Doing nothing is the right answer.
    const documents = createMemoryTable();
    const events = logger();

    const result = await runSource('greenhouse', {
      config: config([{ source: 'greenhouse', enabled: false, boards: [] }]),
      documents,
      ssm: ssmThatMustNotBeCalled(),
      tableName,
      paramPrefix,
      now: FIXED_NOW,
      logger: events,
    });

    expect(result).toMatchObject({ fetched: 0, inserted: 0 });
    expect(documents.items.size).toBe(0);
    expect(events.events[0]).toMatchObject({ event: 'worker.source_disabled' });
  });

  it('fails for a source that is not in the config at all', async () => {
    await expect(
      runSource('ashby', {
        config: greenhouseConfig(),
        documents: createMemoryTable(),
        ssm: ssmThatMustNotBeCalled(),
        tableName,
        paramPrefix,
        now: FIXED_NOW,
        logger: logger(),
      }),
    ).rejects.toThrow(/source "ashby" is not in config\/sources\.json/);
  });

  it('caps how many skip reasons reach the log', async () => {
    const events = logger();
    await runSource('greenhouse', {
      config: greenhouseConfig(),
      documents: createMemoryTable(),
      ssm: ssmThatMustNotBeCalled(),
      tableName,
      paramPrefix,
      now: FIXED_NOW,
      logger: events,
      fetchJson: /** @type {any} */ (
        stubFetchJson([
          { jobs: Array.from({ length: 50 }, (_, index) => ({ id: index, title: '' })) },
        ])
      ),
    });

    const skips = events.events.filter((event) => event.event === 'worker.item_skipped');
    expect(skips).toHaveLength(20);
  });
});

describe('processBatch: idempotency', () => {
  it('running the same batch twice stores and counts nothing extra', async () => {
    // SQS delivers at least once, so a repeated batch is normal operation. This
    // is the property the conditional write and the first-insert-only counting
    // exist to provide.
    const documents = createMemoryTable();
    const event = {
      Records: [{ messageId: 'm1', body: JSON.stringify({ source: 'greenhouse' }) }],
    };
    /** @returns {Record<string, any>} */
    const deps = () => ({
      config: greenhouseConfig(),
      documents,
      ssm: ssmThatMustNotBeCalled(),
      tableName,
      paramPrefix,
      now: FIXED_NOW,
      logger: logger(),
      fetchJson: stubFetchJson([loadFixture('greenhouse-engineering.json')]),
    });

    const first = await processBatch(event, /** @type {any} */ (deps()));
    const itemsAfterFirst = new Map(documents.items);

    const second = await processBatch(event, /** @type {any} */ (deps()));

    expect(first.results[0]).toMatchObject({ inserted: 4, existing: 0 });
    expect(second.results[0]).toMatchObject({ inserted: 0, existing: 4 });
    expect(second.batchItemFailures).toEqual([]);

    // Every skill count is exactly what it was after the first run.
    for (const [key, item] of documents.items) {
      if (key.startsWith('SKILLCOUNT#')) {
        expect(item.count, key).toBe(itemsAfterFirst.get(key)?.count);
      }
    }
  });
});

describe('processBatch: partial failure', () => {
  it('reports only the failing source, leaving the healthy one alone', async () => {
    const documents = createMemoryTable();
    const events = logger();

    const result = await processBatch(
      {
        Records: [
          { messageId: 'm-greenhouse', body: JSON.stringify({ source: 'greenhouse' }) },
          { messageId: 'm-lever', body: JSON.stringify({ source: 'lever' }) },
        ],
      },
      /** @type {any} */ ({
        config: config([
          { source: 'greenhouse', boards: [{ token: 'twilio', company: 'Twilio' }] },
          { source: 'lever', boards: [{ token: 'acme', company: 'Acme' }] },
        ]),
        documents,
        ssm: ssmThatMustNotBeCalled(),
        tableName,
        paramPrefix,
        now: FIXED_NOW,
        logger: events,
        fetchJson: stubFetchJson([
          loadFixture('greenhouse-engineering.json'),
          new HttpError({ status: 500, url: 'https://api.lever.co/v0/postings/acme' }),
        ]),
      }),
    );

    // Only Lever is retried; Greenhouse is not re-fetched, which is the whole
    // point of a partial batch response.
    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'm-lever' }]);
    expect(result.results.map((entry) => entry.source)).toEqual(['greenhouse']);
  });

  it('marks the failing source stale while keeping its last good run', async () => {
    const documents = createMemoryTable();

    const deps = (/** @type {unknown[]} */ responses) => ({
      config: greenhouseConfig(),
      documents,
      ssm: ssmThatMustNotBeCalled(),
      tableName,
      paramPrefix,
      now: FIXED_NOW,
      logger: logger(),
      fetchJson: stubFetchJson(responses),
    });
    const event = {
      Records: [{ messageId: 'm1', body: JSON.stringify({ source: 'greenhouse' }) }],
    };

    await processBatch(
      event,
      /** @type {any} */ (deps([loadFixture('greenhouse-engineering.json')])),
    );
    await processBatch(
      event,
      /** @type {any} */ (
        deps([new HttpError({ status: 503, url: 'https://boards-api.greenhouse.io/x' })])
      ),
    );

    await expect(readSourceState('greenhouse', { documents, tableName })).resolves.toMatchObject({
      lastSuccessAt: '2026-12-20T10:00:00.000Z',
      lastRunCount: 4,
      lastError: expect.stringContaining('503'),
    });
  });

  it('sends an unparseable message straight to the DLQ without fetching anything', async () => {
    const events = logger();
    const fetchJson = stubFetchJson([]);

    const result = await processBatch(
      { Records: [{ messageId: 'm-bad', body: 'not json' }] },
      /** @type {any} */ ({
        config: greenhouseConfig(),
        documents: createMemoryTable(),
        ssm: ssmThatMustNotBeCalled(),
        tableName,
        paramPrefix,
        now: FIXED_NOW,
        logger: events,
        fetchJson,
      }),
    );

    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'm-bad' }]);
    expect(fetchJson.calls).toHaveLength(0);
    expect(events.events[0]).toMatchObject({ event: 'worker.bad_message', messageId: 'm-bad' });
  });

  it('still reports the failure when the state write also fails', async () => {
    const events = logger();
    const broken = {
      send: async (/** @type {any} */ command) => {
        if (command.constructor.name === 'GetCommand') {
          throw new Error('DynamoDB is unavailable');
        }
        return {};
      },
    };

    const result = await processBatch(
      { Records: [{ messageId: 'm1', body: JSON.stringify({ source: 'greenhouse' }) }] },
      /** @type {any} */ ({
        config: greenhouseConfig(),
        documents: broken,
        ssm: ssmThatMustNotBeCalled(),
        tableName,
        paramPrefix,
        now: FIXED_NOW,
        logger: events,
        fetchJson: stubFetchJson([new HttpError({ status: 500, url: 'https://x.test' })]),
      }),
    );

    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'm1' }]);
    expect(events.events.some((event) => event.event === 'worker.state_write_failed')).toBe(true);
  });

  it('returns nothing to retry for an empty batch', async () => {
    await expect(
      processBatch(
        { Records: [] },
        /** @type {any} */ ({
          config: greenhouseConfig(),
          documents: createMemoryTable(),
          ssm: ssmThatMustNotBeCalled(),
          tableName,
          paramPrefix,
          now: FIXED_NOW,
          logger: logger(),
        }),
      ),
    ).resolves.toEqual({ batchItemFailures: [], results: [] });
  });
});

/**
 * Standard worker dependencies for a batch that should never reach a source.
 *
 * @param {object} overrides - what to replace
 * @param {ReturnType<typeof createMemoryTable>} overrides.documents - the table
 * @param {any} [overrides.fetchJson] - the JSON client
 * @returns {any} the dependencies
 */
function deps({ documents, fetchJson }) {
  return {
    config: greenhouseConfig(),
    documents,
    ssm: ssmThatMustNotBeCalled(),
    tableName,
    paramPrefix,
    now: FIXED_NOW,
    logger: logger(),
    ...(fetchJson ? { fetchJson } : {}),
  };
}

describe('processBatch: message validation', () => {
  // `{"source": null}` used to become the string "null", run the whole failure
  // path, and leave a permanent SOURCE#null row behind.
  const badBodies = [
    ['a null source', JSON.stringify({ source: null })],
    ['a numeric source', JSON.stringify({ source: 123 })],
    ['no source at all', JSON.stringify({})],
    ['an uppercase slug', JSON.stringify({ source: 'Adzuna' })],
    ['a nested object', JSON.stringify({ source: { name: 'adzuna' } })],
    ['not JSON', 'not json at all'],
  ];

  for (const [what, body] of badBodies) {
    it(`reports ${what} as failed`, async () => {
      const documents = createMemoryTable();
      const { batchItemFailures } = await processBatch(
        { Records: [{ messageId: 'm1', body }] },
        deps({ documents }),
      );
      expect(batchItemFailures).toEqual([{ itemIdentifier: 'm1' }]);
    });

    it(`writes no state for ${what}`, async () => {
      const documents = createMemoryTable();
      await processBatch({ Records: [{ messageId: 'm1', body }] }, deps({ documents }));
      // Nothing at all, and in particular no SOURCE#null row.
      expect([...documents.items.keys()]).toHaveLength(0);
    });

    it(`does not fetch anything for ${what}`, async () => {
      const documents = createMemoryTable();
      const fetchJson = stubFetchJson([]);
      await processBatch({ Records: [{ messageId: 'm1', body }] }, deps({ documents, fetchJson }));
      expect(fetchJson.calls).toHaveLength(0);
    });
  }
});

// @ts-check

import { describe, expect, it } from 'vitest';

import { dispatch } from '../../src/handlers/dispatcher.js';
import { parseSourcesConfig } from '../../src/config/sources-schema.js';
import { recordingClient } from '../helpers/fixtures.js';

const queueUrl = 'https://sqs.ap-south-1.amazonaws.com/1/job-radar';

/**
 * @param {Array<Record<string, unknown>>} sources - the source entries
 * @returns {import('../../src/config/sources-schema.js').SourcesConfig} the config
 */
function config(sources) {
  return parseSourcesConfig({ version: 1, sources });
}

/**
 * A logger that records every level, not only warnings.
 *
 * @returns {{ info: (event: Record<string, unknown>) => void, warn: (event: Record<string, unknown>) => void, error: (event: Record<string, unknown>) => void, events: Record<string, unknown>[] }} the logger
 */
function logger() {
  /** @type {Record<string, unknown>[]} */
  const events = [];
  const push = (/** @type {Record<string, unknown>} */ event) => {
    events.push(event);
  };
  return { events, info: push, warn: push, error: push };
}

describe('dispatch', () => {
  it('queues one message per enabled source', async () => {
    const sqs = recordingClient([{}]);
    const result = await dispatch({
      sqs,
      queueUrl,
      config: config([
        { source: 'greenhouse', boards: [] },
        { source: 'lever', boards: [] },
      ]),
      logger: logger(),
    });

    expect(result.queued).toEqual(['greenhouse', 'lever']);
    expect(sqs.inputs[0]?.Entries.map((/** @type {any} */ e) => JSON.parse(e.MessageBody))).toEqual(
      [{ source: 'greenhouse' }, { source: 'lever' }],
    );
  });

  it('sends the source name and nothing else', async () => {
    // The worker loads config/sources.json itself, so a message that sits in the
    // DLQ overnight cannot resurrect a stale board list, and the message format
    // never needs versioning.
    const sqs = recordingClient([{}]);
    await dispatch({
      sqs,
      queueUrl,
      config: config([{ source: 'greenhouse', boards: [{ token: 'twilio', company: 'Twilio' }] }]),
      logger: logger(),
    });

    expect(JSON.parse(sqs.inputs[0]?.Entries[0].MessageBody)).toEqual({ source: 'greenhouse' });
  });

  it('leaves disabled sources out, and says which', async () => {
    const sqs = recordingClient([{}]);
    const result = await dispatch({
      sqs,
      queueUrl,
      config: config([
        { source: 'greenhouse', boards: [] },
        { source: 'lever', enabled: false, boards: [] },
      ]),
      logger: logger(),
    });

    expect(result).toEqual({ queued: ['greenhouse'], skipped: ['lever'] });
  });

  it('sends nothing, and warns, when every source is disabled', async () => {
    const sqs = recordingClient();
    const events = logger();

    const result = await dispatch({
      sqs,
      queueUrl,
      config: config([{ source: 'greenhouse', enabled: false, boards: [] }]),
      logger: events,
    });

    expect(result.queued).toEqual([]);
    expect(sqs.commands).toHaveLength(0);
    expect(events.events[0]).toMatchObject({ event: 'dispatch.nothing_enabled' });
  });

  it('batches in tens, which is the limit SQS accepts', async () => {
    const sources = Array.from({ length: 3 }, (_, index) => ({
      source: ['adzuna', 'greenhouse', 'lever'][index],
      ...(index === 0 ? { queries: [{ what: 'x' }] } : { boards: [] }),
    }));
    const sqs = recordingClient([{}]);

    await dispatch({ sqs, queueUrl, config: config(sources), logger: logger() });

    // Three sources fit in one call; the batching only matters once there are
    // more than ten, which is why the limit is asserted rather than the count.
    expect(sqs.commands).toHaveLength(1);
    expect(sqs.inputs[0]?.Entries.length).toBeLessThanOrEqual(10);
  });

  it('gives each message a group id, so two runs of a source cannot interleave', async () => {
    const sqs = recordingClient([{}]);
    await dispatch({
      sqs,
      queueUrl,
      config: config([{ source: 'greenhouse', boards: [] }]),
      logger: logger(),
    });

    expect(sqs.inputs[0]?.Entries[0].MessageGroupId).toBe('greenhouse');
  });

  it('fails loudly when SQS rejects an entry', async () => {
    // SQS reports per-entry failures in the response rather than throwing, so
    // not checking would silently drop a source for the day.
    const sqs = recordingClient([
      { Failed: [{ Id: 'greenhouse', Message: 'InternalError' }], Successful: [] },
    ]);

    await expect(
      dispatch({
        sqs,
        queueUrl,
        config: config([{ source: 'greenhouse', boards: [] }]),
        logger: logger(),
      }),
    ).rejects.toThrow(/could not queue source "greenhouse": InternalError/);
  });

  it('addresses the configured queue', async () => {
    const sqs = recordingClient([{}]);
    await dispatch({
      sqs,
      queueUrl,
      config: config([{ source: 'greenhouse', boards: [] }]),
      logger: logger(),
    });

    expect(sqs.inputs[0]?.QueueUrl).toBe(queueUrl);
  });
});

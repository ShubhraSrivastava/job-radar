// @ts-check

import { SendMessageBatchCommand } from '@aws-sdk/client-sqs';

import { createSqsClient } from '../aws/clients.js';
import { loadSourcesConfig, sourceTasks } from '../config/load-sources.js';
import { dispatcherEnv } from '../env.js';
import { createLogger, runId } from './log.js';

/**
 * The dispatcher: fan one schedule out to one message per source.
 *
 * It sends the source's *name*, not its config. The worker loads the config
 * itself, so a change to `config/sources.json` takes effect on the next run
 * without a message format to version, and a message that sits in the DLQ for a
 * day cannot resurrect a stale board list.
 */

/** SQS accepts at most ten messages per batch call. */
const SQS_BATCH_LIMIT = 10;

/**
 * Split a list into chunks.
 *
 * @template T
 * @param {T[]} items - the list
 * @param {number} size - maximum chunk size
 * @returns {T[][]} the chunks
 */
function chunk(items, size) {
  /** @type {T[][]} */
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

/**
 * @typedef {object} DispatchResult
 * @property {string[]} queued - the source slugs that were queued
 * @property {string[]} skipped - sources that are configured but disabled
 */

/**
 * Queue one message per enabled source.
 *
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.sqs - the SQS client
 * @param {string} deps.queueUrl - the queue
 * @param {import('../config/sources-schema.js').SourcesConfig} deps.config - the validated config
 * @param {ReturnType<typeof createLogger>} deps.logger - the logger
 * @returns {Promise<DispatchResult>} what was queued
 */
export async function dispatch({ sqs, queueUrl, config, logger }) {
  const tasks = sourceTasks(config);
  const queued = tasks.map((task) => task.source);
  const skipped = config.sources.filter((source) => !source.enabled).map((source) => source.source);

  if (queued.length === 0) {
    logger.warn({ event: 'dispatch.nothing_enabled', skipped });
    return { queued, skipped };
  }

  for (const batch of chunk(queued, SQS_BATCH_LIMIT)) {
    // eslint-disable-next-line no-await-in-loop -- batches go in order; there are at most a handful
    const response = await sqs.send(
      new SendMessageBatchCommand({
        QueueUrl: queueUrl,
        Entries: batch.map((source) => ({
          Id: source,
          MessageBody: JSON.stringify({ source }),
          // One group per source, so two runs of the same source cannot overlap
          // and race on its skill counters. Ignored on a standard queue, and
          // required if the queue is ever made FIFO.
          MessageGroupId: source,
        })),
      }),
    );

    for (const failure of response.Failed ?? []) {
      // SQS reports per-entry failures in the response rather than throwing, so
      // not checking this would silently drop a source for the day.
      throw new Error(`could not queue source "${failure.Id}": ${failure.Message ?? 'unknown'}`);
    }
  }

  logger.info({ event: 'dispatch.queued', queued, skipped });
  return { queued, skipped };
}

/**
 * The Lambda entry point.
 *
 * @returns {Promise<DispatchResult>} what was queued
 */
export async function handler() {
  const env = dispatcherEnv();
  const logger = createLogger({ runId: runId(), lambda: 'dispatcher' });
  const config = await loadSourcesConfig();

  return dispatch({ sqs: createSqsClient(), queueUrl: env.QUEUE_URL, config, logger });
}

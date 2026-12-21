// @ts-check

import { sourceSlugSchema } from '@job-radar/core';
import { z } from 'zod';

import { adapterFor } from '../adapters/index.js';
import { createDocumentClient } from '../aws/dynamodb.js';
import { createSsmClient } from '../aws/ssm.js';
import { adzunaCredentials } from '../aws/params.js';
import { loadSourcesConfig } from '../config/load-sources.js';
import { workerEnv } from '../env.js';
import { fetchJson } from '../http/fetch-json.js';
import { createRateLimiter } from '../http/rate-limit.js';
import { recordFailure, recordSuccess } from '../store/source-state.js';
import { savePostings } from '../store/postings.js';
import { createLogger, runId } from './log.js';

/**
 * The worker: fetch one source, normalize it, store it.
 *
 * One SQS message is one source. A source that fails is reported back to SQS as
 * a partial batch failure, so only that message is retried and the sources that
 * succeeded in the same batch are not re-fetched — which would otherwise mean
 * hammering a healthy API because a different one was down.
 */

/**
 * The credentials a source needs, if any.
 *
 * @param {string} source - the source slug
 * @param {object} deps - injected dependencies
 * @param {string} deps.paramPrefix - the SSM prefix
 * @param {{ send: (command: any) => Promise<any> }} deps.ssm - the SSM client
 * @returns {Promise<{ credentials?: { appId: string, appKey: string } }>} the credentials
 */
async function credentialsFor(source, { paramPrefix, ssm }) {
  if (source !== 'adzuna') {
    // The board APIs are public. Asking SSM for keys they do not need would be
    // a pointless call and a pointless IAM grant.
    return {};
  }
  return { credentials: await adzunaCredentials(paramPrefix, { ssm }) };
}

/**
 * @typedef {object} SourceRunResult
 * @property {string} source - the source slug
 * @property {number} fetched - postings the adapter returned
 * @property {number} inserted - postings newly written
 * @property {number} existing - postings already stored
 * @property {number} skipped - items the adapter could not normalize
 * @property {number} failedRequests - requests the adapter tolerated
 * @property {number} counterWrites - skill-counter writes made
 */

/**
 * Run one source end to end.
 *
 * @param {string} source - the source slug
 * @param {object} deps - injected dependencies
 * @param {import('../config/sources-schema.js').SourcesConfig} deps.config - the validated config
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {{ send: (command: any) => Promise<any> }} deps.ssm - the SSM client
 * @param {string} deps.tableName - the table
 * @param {string} deps.paramPrefix - the SSM prefix
 * @param {Date} deps.now - the run instant
 * @param {ReturnType<typeof createLogger>} deps.logger - the logger
 * @param {typeof fetchJson} [deps.fetchJson] - the JSON client, injected in tests
 * @returns {Promise<SourceRunResult>} what the run did
 */
export async function runSource(source, deps) {
  const { config, documents, ssm, tableName, paramPrefix, now, logger } = deps;

  const sourceConfig = config.sources.find((entry) => entry.source === source);
  if (!sourceConfig) {
    throw new Error(`source "${source}" is not in config/sources.json`);
  }
  if (!sourceConfig.enabled) {
    // Not an error: the dispatcher queued it before the config changed, or a
    // message was replayed from the DLQ. Doing nothing is the right answer.
    logger.info({ event: 'worker.source_disabled', source });
    return {
      source,
      fetched: 0,
      inserted: 0,
      existing: 0,
      skipped: 0,
      failedRequests: 0,
      counterWrites: 0,
    };
  }

  const extra = await credentialsFor(source, { paramPrefix, ssm });
  const adapter = adapterFor(source);

  const { postings, stats } = await adapter(
    { ...sourceConfig, defaults: config.defaults },
    {
      ...extra,
      fetchJson: deps.fetchJson ?? fetchJson,
      waitTurn: createRateLimiter({ minIntervalMs: config.defaults.minIntervalMs }),
      now,
      logger,
    },
  );

  const written = await savePostings(postings, { documents, tableName, now });

  logger.info({
    event: 'worker.source_done',
    source,
    fetched: postings.length,
    requests: stats.requests,
    received: stats.received,
    skipped: stats.skipped,
    duplicates: stats.duplicates,
    // Requests the adapter tolerated. A source can now succeed with a dead
    // endpoint behind it, so without this a retired Greenhouse board would be
    // invisible: the run summary would read ok forever and the panel with it.
    failedRequests: stats.failedRequests,
    inserted: written.inserted,
    existing: written.existing,
    counterWrites: written.counterWrites,
  });

  // Reasons are logged separately and capped: a feed that breaks completely
  // would otherwise write one CloudWatch line per item.
  for (const reason of stats.reasons.slice(0, 20)) {
    logger.warn({ event: 'worker.item_skipped', source, reason });
  }

  await recordSuccess(
    { source, count: postings.length, failedRequests: stats.failedRequests, now },
    { documents, tableName },
  );

  return {
    source,
    fetched: postings.length,
    inserted: written.inserted,
    existing: written.existing,
    skipped: stats.skipped,
    failedRequests: stats.failedRequests,
    counterWrites: written.counterWrites,
  };
}

/**
 * @typedef {object} SqsRecord
 * @property {string} messageId - SQS message id
 * @property {string} body - the message body
 */

/**
 * What the dispatcher puts in an SQS message.
 *
 * A queue is an external boundary even when we own both ends: a replay from the
 * DLQ, a hand-written test message or a future change to the dispatcher all
 * arrive here. Without this, `{"source": null}` became the string "null", ran
 * the full failure path and left a permanent `SOURCE#null` row in the table.
 */
const messageSchema = z.object({ source: sourceSlugSchema });

/**
 * Handle one SQS batch, reporting per-message failures.
 *
 * @param {{ Records: SqsRecord[] }} event - the SQS event
 * @param {object} deps - injected dependencies, as for `runSource`
 * @param {import('../config/sources-schema.js').SourcesConfig} deps.config - the validated config
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {{ send: (command: any) => Promise<any> }} deps.ssm - the SSM client
 * @param {string} deps.tableName - the table
 * @param {string} deps.paramPrefix - the SSM prefix
 * @param {Date} deps.now - the run instant
 * @param {ReturnType<typeof createLogger>} deps.logger - the logger
 * @param {typeof fetchJson} [deps.fetchJson] - the JSON client, injected in tests
 * @returns {Promise<{ batchItemFailures: { itemIdentifier: string }[], results: SourceRunResult[] }>} the SQS partial-batch response
 */
export async function processBatch(event, deps) {
  /** @type {{ itemIdentifier: string }[]} */
  const batchItemFailures = [];
  /** @type {SourceRunResult[]} */
  const results = [];

  for (const record of event.Records ?? []) {
    /** @type {string} */
    let source;
    try {
      source = messageSchema.parse(JSON.parse(record.body)).source;
    } catch (error) {
      // A body that will not parse, or that does not name a source, will never
      // do so on a retry. Burning all three attempts would land it in the DLQ
      // anyway, so send it straight there by reporting it as failed without
      // re-fetching anything — and, importantly, without writing any state for
      // a source name we do not actually recognise.
      deps.logger.error({
        event: 'worker.bad_message',
        messageId: record.messageId,
        reason: error instanceof Error ? error.message : String(error),
      });
      batchItemFailures.push({ itemIdentifier: record.messageId });
      continue;
    }

    try {
      // eslint-disable-next-line no-await-in-loop -- sources run one at a time so their rate limiters and the worker's reserved concurrency both hold
      results.push(await runSource(source, deps));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      deps.logger.error({ event: 'worker.source_failed', source, reason });

      // Recorded before the message is reported as failed, so meta.json can mark
      // the source stale even if every retry also fails.
      // eslint-disable-next-line no-await-in-loop -- one source's bookkeeping must finish before the next runs
      await recordFailure({ source, error: reason, now: deps.now }, deps).catch(
        (/** @type {unknown} */ stateError) => {
          deps.logger.error({
            event: 'worker.state_write_failed',
            source,
            reason: stateError instanceof Error ? stateError.message : String(stateError),
          });
        },
      );

      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures, results };
}

/**
 * The Lambda entry point.
 *
 * @param {{ Records: SqsRecord[] }} event - the SQS event
 * @returns {Promise<{ batchItemFailures: { itemIdentifier: string }[] }>} the partial-batch response
 */
export async function handler(event) {
  const env = workerEnv();
  const logger = createLogger({ runId: runId(), lambda: 'worker' });
  const config = await loadSourcesConfig();

  const { batchItemFailures } = await processBatch(event, {
    config,
    documents: createDocumentClient(),
    ssm: createSsmClient(),
    tableName: env.TABLE_NAME,
    paramPrefix: env.ADZUNA_PARAM_PREFIX,
    now: new Date(),
    logger,
  });

  // Only this shape is returned: Lambda reads `batchItemFailures` and leaves
  // everything else in the object alone, but returning the run stats as well
  // would put every posting count into the response payload for no reader.
  return { batchItemFailures };
}

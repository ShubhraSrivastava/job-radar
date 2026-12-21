// @ts-check

import { PutObjectCommand } from '@aws-sdk/client-s3';
import { allSkills } from '@job-radar/core';

import { createDocumentClient } from '../aws/dynamodb.js';
import { createS3Client } from '../aws/s3.js';
import { loadSourcesConfig } from '../config/load-sources.js';
import { publisherEnv } from '../env.js';
import {
  buildMetaDocument,
  buildPostingsDocument,
  buildTrendsDocument,
  trendWindow,
} from '../publish/documents.js';
import { readRecentPostings, readSkillCounts } from '../store/read.js';
import { readSourceState } from '../store/source-state.js';
import { createLogger, runId } from './log.js';

/**
 * The publisher: turn the table into three static files.
 *
 * Runs on its own schedule, roughly half an hour after the dispatcher, so the
 * workers have finished. It reads, it writes to S3, and it never mutates the
 * table — which means re-running it is always safe and is the first thing to
 * try when the dashboard looks wrong.
 */

/**
 * How long a browser may cache a document.
 *
 * Five minutes, not a day: the data changes once a day but the whole point of
 * the source-health panel is to notice when it has not. A short TTL costs a
 * handful of extra CloudFront requests, which are free at this volume.
 */
const CACHE_CONTROL = 'public, max-age=300';

/**
 * Write one document to S3.
 *
 * @param {string} key - the object key, e.g. `data/postings.json`
 * @param {unknown} document - the document
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.s3 - the S3 client
 * @param {string} deps.bucket - the bucket
 * @returns {Promise<number>} the number of bytes written
 */
export async function putDocument(key, document, { s3, bucket }) {
  const body = JSON.stringify(document);
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: 'application/json',
      CacheControl: CACHE_CONTROL,
    }),
  );
  return Buffer.byteLength(body);
}

/**
 * Read every configured skill's counts over the window.
 *
 * One Query per skill in the dictionary — 116 of them, once a day. The
 * dictionary is the complete set of names that can ever have been counted, so
 * there is nothing to discover and no scan to run.
 *
 * @param {object} input - the window
 * @param {number} input.windowDays - how many days
 * @param {Date} input.now - the end of the window
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @returns {Promise<Map<string, Map<string, number>>>} skill to (date key to count)
 */
export async function readAllSkillCounts({ windowDays, now }, { documents, tableName }) {
  const { from, to } = trendWindow(windowDays, now);
  /** @type {Map<string, Map<string, number>>} */
  const bySkill = new Map();

  for (const skill of allSkills()) {
    // eslint-disable-next-line no-await-in-loop -- one small Query per skill, once a day; parallelising them would spike read capacity for no benefit
    const counts = await readSkillCounts({ skill, from, to }, { documents, tableName });
    if (counts.size > 0) {
      bySkill.set(skill, counts);
    }
  }

  return bySkill;
}

/**
 * @typedef {object} PublishResult
 * @property {number} postings - how many postings were published
 * @property {number} skills - how many skills had any demand in the window
 * @property {Record<string, number>} bytes - bytes written per document
 */

/**
 * Build and publish all three documents.
 *
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {{ send: (command: any) => Promise<any> }} deps.s3 - the S3 client
 * @param {string} deps.tableName - the table
 * @param {string} deps.bucket - the bucket
 * @param {import('../config/sources-schema.js').SourcesConfig} deps.config - the validated config
 * @param {number} deps.windowDays - trend window
 * @param {number} deps.postingLimit - how many postings to publish
 * @param {Date} deps.now - the run instant
 * @param {ReturnType<typeof createLogger>} deps.logger - the logger
 * @returns {Promise<PublishResult>} what was published
 */
export async function publish(deps) {
  const { documents, s3, tableName, bucket, config, windowDays, postingLimit, now, logger } = deps;

  const postings = await readRecentPostings(
    { days: windowDays, limit: postingLimit, now },
    { documents, tableName },
  );
  const countsBySkill = await readAllSkillCounts({ windowDays, now }, { documents, tableName });

  /** @type {import('../publish/documents.js').SourceStateInput[]} */
  const states = [];
  for (const source of config.sources) {
    // eslint-disable-next-line no-await-in-loop -- one Get per configured source, of which there are three
    const state = await readSourceState(source.source, { documents, tableName });
    states.push({
      // A source that has never run is reported rather than left out:
      // "configured but never succeeded" is exactly what the panel should say.
      source: source.source,
      lastSuccessAt: null,
      lastRunCount: 0,
      lastError: null,
      ...state,
      // Taken from the config, not the table, so switching a source off is
      // reflected on the next publish without needing it to run first.
      enabled: source.enabled,
    });
  }

  const documentsToWrite = /** @type {const} */ ([
    ['data/postings.json', buildPostingsDocument(postings, { now })],
    ['data/trends.json', buildTrendsDocument(countsBySkill, { windowDays, now })],
    ['data/meta.json', buildMetaDocument(states, { now })],
  ]);

  // Every document is built and validated before any is written. A half-published
  // set — new postings beside yesterday's trends — is worse than none, because
  // the dashboard would render it without complaint.
  /** @type {Record<string, number>} */
  const bytes = {};
  for (const [key, document] of documentsToWrite) {
    // eslint-disable-next-line no-await-in-loop -- three small writes, in a fixed order
    bytes[key] = await putDocument(key, document, { s3, bucket });
  }

  const result = { postings: postings.length, skills: countsBySkill.size, bytes };
  logger.info({ event: 'publish.done', ...result });
  return result;
}

/**
 * The Lambda entry point.
 *
 * @returns {Promise<PublishResult>} what was published
 */
export async function handler() {
  const env = publisherEnv();
  const logger = createLogger({ runId: runId(), lambda: 'publisher' });
  const config = await loadSourcesConfig();

  return publish({
    documents: createDocumentClient(),
    s3: createS3Client(),
    tableName: env.TABLE_NAME,
    bucket: env.BUCKET_NAME,
    config,
    windowDays: env.TREND_WINDOW_DAYS,
    postingLimit: env.POSTING_LIMIT,
    now: new Date(),
    logger,
  });
}

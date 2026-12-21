// @ts-check

import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

import { sourceStateKey } from './keys.js';

/**
 * Each source's last-run state.
 *
 * This is what `meta.json` is built from, and it is the only way the dashboard
 * can tell "no React jobs today" from "the Adzuna adapter has been broken for a
 * week". A pipeline that cannot say which of those it is has no business
 * drawing trend lines.
 */

/**
 * @typedef {object} SourceState
 * @property {string} source - the source slug
 * @property {string | null} lastSuccessAt - ISO instant of the last successful run
 * @property {number} lastRunCount - postings fetched on that run
 * @property {string | null} lastError - the last failure's message, if any
 * @property {string | null} lastAttemptAt - ISO instant of the last run, successful or not
 * @property {number} lastFailedRequests - requests tolerated on the last good run
 */

/**
 * Read a source's state.
 *
 * @param {string} source - the source slug
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @returns {Promise<SourceState | null>} the state, or null when the source has never run
 */
export async function readSourceState(source, { documents, tableName }) {
  const response = await documents.send(
    new GetCommand({ TableName: tableName, Key: sourceStateKey(source) }),
  );
  if (!response.Item) {
    return null;
  }
  const item = response.Item;
  return {
    source,
    lastSuccessAt: item.lastSuccessAt ?? null,
    lastRunCount: typeof item.lastRunCount === 'number' ? item.lastRunCount : 0,
    lastError: item.lastError ?? null,
    lastAttemptAt: item.lastAttemptAt ?? null,
    lastFailedRequests: typeof item.lastFailedRequests === 'number' ? item.lastFailedRequests : 0,
  };
}

/**
 * Record a successful run.
 *
 * `lastError` is cleared, because a source that has just succeeded is not in
 * error any more — keeping the old message would leave the dashboard reporting
 * a fault that has been fixed.
 *
 * @param {object} input - what happened
 * @param {string} input.source - the source slug
 * @param {number} input.count - postings fetched
 * @param {number} [input.failedRequests] - requests the adapter tolerated
 * @param {Date} input.now - the run instant
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @returns {Promise<void>} nothing
 */
export async function recordSuccess(
  { source, count, failedRequests = 0, now },
  { documents, tableName },
) {
  const at = now.toISOString();
  await documents.send(
    new PutCommand({
      TableName: tableName,
      Item: {
        ...sourceStateKey(source),
        source,
        lastSuccessAt: at,
        lastAttemptAt: at,
        lastRunCount: count,
        lastFailedRequests: failedRequests,
        lastError: null,
      },
    }),
  );
}

/**
 * Record a failed run, keeping the last success intact.
 *
 * The previous `lastSuccessAt` and `lastRunCount` are preserved deliberately:
 * DESIGN.md says a failing source keeps its last good data and is marked stale,
 * so the publisher needs to know when that good data was from.
 *
 * @param {object} input - what happened
 * @param {string} input.source - the source slug
 * @param {string} input.error - the failure message
 * @param {Date} input.now - the run instant
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @returns {Promise<void>} nothing
 */
export async function recordFailure({ source, error, now }, { documents, tableName }) {
  const previous = await readSourceState(source, { documents, tableName });
  await documents.send(
    new PutCommand({
      TableName: tableName,
      Item: {
        ...sourceStateKey(source),
        source,
        lastSuccessAt: previous?.lastSuccessAt ?? null,
        lastRunCount: previous?.lastRunCount ?? 0,
        lastFailedRequests: previous?.lastFailedRequests ?? 0,
        lastAttemptAt: now.toISOString(),
        lastError: error,
      },
    }),
  );
}

// @ts-check

import { DeleteCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { SAVED_STATUSES, postingIdSchema } from '@job-radar/core';

import { postingIdFromSavedKey, savedStateKey, savedStatePartition } from './keys.js';

/**
 * Saved, applied and ignored state, the one thing the dashboard cannot hold
 * itself.
 *
 * Everything else in the UI is derived from published JSON and filtered in the
 * browser. This is the only mutable per-user state, which is why it is also the
 * only reason an API Lambda exists at all.
 */

/**
 * Every saved state, newest first.
 *
 * One Query on a single partition: there is exactly one user, so there is
 * nothing to paginate across and no index to add.
 *
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @returns {Promise<import('@job-radar/core').SavedState[]>} the saved states
 */
export async function listSavedStates({ documents, tableName }) {
  /** @type {import('@job-radar/core').SavedState[]} */
  const states = [];
  /** @type {Record<string, unknown> | undefined} */
  let startKey;

  do {
    // eslint-disable-next-line no-await-in-loop -- pagination is sequential by definition
    const response = await documents.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :prefix)',
        ExpressionAttributeNames: { '#pk': 'PK', '#sk': 'SK' },
        ExpressionAttributeValues: { ':pk': savedStatePartition(), ':prefix': 'SAVED#' },
        ExclusiveStartKey: startKey,
      }),
    );

    for (const item of response.Items ?? []) {
      states.push({
        postingId: item.postingId ?? postingIdFromSavedKey(String(item.SK)),
        status: item.status,
        note: item.note ?? null,
        updatedAt: item.updatedAt,
      });
    }
    startKey = response.LastEvaluatedKey;
  } while (startKey);

  return states.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Set a posting's saved state.
 *
 * @param {object} input - the new state
 * @param {string} input.postingId - the posting id
 * @param {import('@job-radar/core').SavedState['status']} input.status - saved, applied or ignored
 * @param {string | null} [input.note] - a free-text note
 * @param {Date} input.now - when this happened
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @returns {Promise<import('@job-radar/core').SavedState>} the stored state
 * @throws {Error} when the status is not one of the three, or the id is malformed
 */
export async function putSavedState(
  { postingId, status, note = null, now },
  { documents, tableName },
) {
  if (!(/** @type {readonly string[]} */ (SAVED_STATUSES).includes(status))) {
    throw new Error(`status must be one of ${SAVED_STATUSES.join(', ')}, got ${status}`);
  }
  // Checked here as well as in the API handler. This function is what turns a
  // posting id into a sort key, so the guard belongs where the key is built —
  // not only in the one caller that happens to be in front of it today.
  if (!postingIdSchema.safeParse(postingId).success) {
    throw new Error('postingId must be <source>:<externalId>');
  }

  const state = { postingId, status, note, updatedAt: now.toISOString() };
  await documents.send(
    new PutCommand({
      TableName: tableName,
      Item: { ...savedStateKey(postingId), ...state },
    }),
  );
  return state;
}

/**
 * Clear a posting's saved state.
 *
 * A delete rather than a fourth status: "none" is the absence of a decision,
 * and storing it as a value would mean the table grew with every posting the
 * user merely looked at.
 *
 * @param {string} postingId - the posting id
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @returns {Promise<void>} nothing
 * @throws {Error} when the id is malformed
 */
export async function deleteSavedState(postingId, { documents, tableName }) {
  if (!postingIdSchema.safeParse(postingId).success) {
    throw new Error('postingId must be <source>:<externalId>');
  }
  await documents.send(new DeleteCommand({ TableName: tableName, Key: savedStateKey(postingId) }));
}

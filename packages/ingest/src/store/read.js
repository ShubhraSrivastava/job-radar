// @ts-check

import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { dateKeyRange } from '@job-radar/core';

import { postingPartition, skillCountPartition } from './keys.js';

/**
 * The publisher's reads.
 *
 * Both are Queries on known partitions, which is the whole reason the key
 * scheme looks the way it does. A GSI would be the obvious alternative and
 * would also be the first thing on this project to cost money for nothing.
 */

/**
 * Every item in one partition, following pagination.
 *
 * @param {object} input - the query
 * @param {string} input.partition - the partition key
 * @param {Record<string, unknown>} [input.extra] - extra QueryCommand fields
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @returns {Promise<Record<string, any>[]>} the items
 */
async function queryAll({ partition, extra = {} }, { documents, tableName }) {
  /** @type {Record<string, any>[]} */
  const items = [];
  /** @type {Record<string, unknown> | undefined} */
  let startKey;

  do {
    // eslint-disable-next-line no-await-in-loop -- pagination is sequential by definition
    const response = await documents.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: '#pk = :pk',
        ExpressionAttributeNames: { '#pk': 'PK' },
        ExpressionAttributeValues: { ':pk': partition },
        ExclusiveStartKey: startKey,
        ...extra,
      }),
    );
    items.push(...(response.Items ?? []));
    startKey = response.LastEvaluatedKey;
  } while (startKey);

  return items;
}

/**
 * Postings from the last `days` days, newest posting first.
 *
 * One Query per day. That is up to 90 small Queries, which sounds like a lot
 * until you price the alternative: a GSI on `postedAt` would double the write
 * cost of every posting forever to save a once-a-day read.
 *
 * @param {object} input - the window
 * @param {number} input.days - how many days back to read
 * @param {number} input.limit - stop once this many postings are collected
 * @param {Date} input.now - the end of the window
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @returns {Promise<import('@job-radar/core').Posting[]>} the postings
 */
export async function readRecentPostings({ days, limit, now }, { documents, tableName }) {
  /** @type {import('@job-radar/core').Posting[]} */
  const postings = [];

  // Newest day first, so the limit cuts the oldest postings rather than an
  // arbitrary slice of the middle.
  for (const dateKey of [...dateKeyRange(days, now)].reverse()) {
    if (postings.length >= limit) {
      break;
    }
    // eslint-disable-next-line no-await-in-loop -- one day at a time, and we stop as soon as the limit is reached
    const items = await queryAll(
      { partition: postingPartition(dateKey) },
      { documents, tableName },
    );
    for (const item of items) {
      const { PK: _pk, SK: _sk, ...posting } = item;
      postings.push(/** @type {import('@job-radar/core').Posting} */ (posting));
    }
  }

  return postings
    .sort((a, b) => b.postedAt.localeCompare(a.postedAt) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

/**
 * One skill's daily counts over a window, as a date-to-count map.
 *
 * @param {object} input - the query
 * @param {string} input.skill - the canonical skill name
 * @param {string} input.from - the first date key to include
 * @param {string} input.to - the last date key to include
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @returns {Promise<Map<string, number>>} date key to count
 */
export async function readSkillCounts({ skill, from, to }, { documents, tableName }) {
  const items = await queryAll(
    {
      partition: skillCountPartition(skill),
      extra: {
        KeyConditionExpression: '#pk = :pk AND #sk BETWEEN :from AND :to',
        ExpressionAttributeNames: { '#pk': 'PK', '#sk': 'SK' },
        ExpressionAttributeValues: {
          ':pk': skillCountPartition(skill),
          ':from': from,
          ':to': to,
        },
      },
    },
    { documents, tableName },
  );

  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const item of items) {
    if (typeof item.count === 'number' && item.count > 0) {
      counts.set(String(item.SK), item.count);
    }
  }
  return counts;
}

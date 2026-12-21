// @ts-check

import { toDateKey } from '@job-radar/core';
import { PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

import { SKILL_COUNT_TTL_DAYS, postingKey, skillCountKey } from './keys.js';

/**
 * Writing postings and their skill counts.
 *
 * The idempotency rule from CLAUDE.md lives here: a posting is written with a
 * condition that it does not already exist, and its skills are counted only
 * when that write actually inserted something. Re-running a day therefore
 * changes nothing, which matters because SQS delivers at least once and a
 * retried batch is normal operation, not an error.
 */

/**
 * Store one posting, if it is not already stored.
 *
 * @param {import('@job-radar/core').Posting} posting - the normalized posting
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @returns {Promise<boolean>} true when this call inserted the posting
 */
export async function putPostingIfNew(posting, { documents, tableName }) {
  const key = postingKey(posting);
  try {
    await documents.send(
      new PutCommand({
        TableName: tableName,
        Item: { ...key, ...posting },
        // The whole pipeline's idempotency rests on this one line.
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
    return true;
  } catch (error) {
    if (isConditionalCheckFailure(error)) {
      return false;
    }
    throw error;
  }
}

/**
 * Whether an error is DynamoDB refusing a write because the item already exists.
 *
 * @param {unknown} error - the error from a write
 * @returns {boolean} true when the condition failed
 */
export function isConditionalCheckFailure(error) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'ConditionalCheckFailedException'
  );
}

/**
 * @typedef {object} SkillTally
 * @property {string} skill - the canonical skill name
 * @property {string} dateKey - the UTC day the postings were posted
 * @property {number} count - how many postings mentioned it that day
 */

/**
 * Count the skills across a batch of postings, grouped by skill and day.
 *
 * Aggregating in memory first is a cost decision, not a style one. One
 * `ADD count` per skill per posting would be roughly 20 000 writes a day at
 * 2000 postings with ten skills each — about $0.75 a month, on a project whose
 * budget is zero. Tallying first turns that into at most one write per
 * (skill, day) pair actually seen, which in practice is a few hundred.
 *
 * @param {import('@job-radar/core').Posting[]} postings - the postings that were newly inserted
 * @returns {SkillTally[]} one entry per skill and day
 */
export function tallySkills(postings) {
  /** @type {Map<string, SkillTally>} */
  const tallies = new Map();

  for (const posting of postings) {
    const dateKey = toDateKey(posting.postedAt);
    for (const skill of posting.skills) {
      // A tab cannot appear in a canonical skill name or a date key, so it is
      // safe as a separator; `${skill}-${dateKey}` would not be.
      const mapKey = `${skill}\t${dateKey}`;
      const existing = tallies.get(mapKey);
      if (existing) {
        existing.count += 1;
      } else {
        tallies.set(mapKey, { skill, dateKey, count: 1 });
      }
    }
  }

  return [...tallies.values()];
}

/**
 * Add the tallied counts to the table.
 *
 * `ADD` rather than a read-then-write: two workers running different sources can
 * both touch the same skill on the same day, and an atomic counter is the only
 * way that stays correct without a lock.
 *
 * @param {SkillTally[]} tallies - from `tallySkills`
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @param {Date} deps.now - the run instant, for the TTL
 * @returns {Promise<number>} how many counter writes were made
 */
export async function addSkillCounts(tallies, { documents, tableName, now }) {
  // The TTL is measured from the run, not from the posting's date: a count for
  // an old posting discovered today should still be kept for the full window.
  const expiresAt = Math.floor(now.getTime() / 1000) + SKILL_COUNT_TTL_DAYS * 86_400;

  for (const tally of tallies) {
    // eslint-disable-next-line no-await-in-loop -- writes go one at a time to stay inside the worker's reserved concurrency and off DynamoDB's partition limits
    await documents.send(
      new UpdateCommand({
        TableName: tableName,
        Key: skillCountKey(tally.skill, tally.dateKey),
        UpdateExpression: 'ADD #count :count SET #skill = :skill, #expiresAt = :expiresAt',
        ExpressionAttributeNames: {
          '#count': 'count',
          '#skill': 'skill',
          '#expiresAt': 'expiresAt',
        },
        ExpressionAttributeValues: {
          ':count': tally.count,
          ':skill': tally.skill,
          ':expiresAt': expiresAt,
        },
      }),
    );
  }

  return tallies.length;
}

/**
 * @typedef {object} SaveResult
 * @property {number} inserted - postings written by this call
 * @property {number} existing - postings already present
 * @property {number} counterWrites - skill-counter writes made
 */

/**
 * Store a run's postings and count the skills of the new ones.
 *
 * @param {import('@job-radar/core').Posting[]} postings - normalized postings
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @param {Date} deps.now - the run instant
 * @returns {Promise<SaveResult>} what was written
 */
export async function savePostings(postings, { documents, tableName, now }) {
  /** @type {import('@job-radar/core').Posting[]} */
  const inserted = [];
  let existing = 0;

  for (const posting of postings) {
    // eslint-disable-next-line no-await-in-loop -- see addSkillCounts: serial writes keep the worker inside its reserved concurrency
    const isNew = await putPostingIfNew(posting, { documents, tableName });
    if (isNew) {
      inserted.push(posting);
    } else {
      existing += 1;
    }
  }

  const counterWrites = await addSkillCounts(tallySkills(inserted), {
    documents,
    tableName,
    now,
  });

  return { inserted: inserted.length, existing, counterWrites };
}

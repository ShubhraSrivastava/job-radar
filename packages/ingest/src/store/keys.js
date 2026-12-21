// @ts-check

import { toDateKey } from '@job-radar/core';

/**
 * The single table's key scheme.
 *
 * One place, so a reader and a writer cannot disagree about where an item
 * lives. Every key is derived from the data itself rather than from the clock,
 * which is what makes re-running a day a no-op.
 */

/** How long a posting lives, per DESIGN.md. */
export const POSTING_TTL_DAYS = 90;

/** How long a skill count lives: longer than the postings it was derived from. */
export const SKILL_COUNT_TTL_DAYS = 400;

/** The single user this radar serves. */
export const USER_ID = 'me';

/**
 * A posting's key.
 *
 * Partitioned by the day it was posted and sorted by source and id, so the
 * publisher can read a date range with one Query per day and no index.
 *
 * @param {{ source: string, externalId: string, postedAt: string }} posting - the posting
 * @returns {{ PK: string, SK: string }} the key
 */
export function postingKey({ source, externalId, postedAt }) {
  return { PK: `POSTING#${toDateKey(postedAt)}`, SK: `${source}#${externalId}` };
}

/**
 * The partition holding every posting from one day.
 *
 * @param {string} dateKey - a UTC `YYYY-MM-DD`
 * @returns {string} the partition key
 */
export function postingPartition(dateKey) {
  return `POSTING#${dateKey}`;
}

/**
 * A skill's count for one day.
 *
 * Keyed by the day the posting was **posted**, not the day we first saw it.
 * DESIGN.md originally said first-fetch; that makes the series a function of
 * when the pipeline ran, so an outage carves a false dip and the catch-up run
 * puts a false spike beside it. Adzuna's `max_days_old` window would smear a
 * week of adverts onto whichever day we happened to fetch, and the very first
 * run would file every backfilled posting under day one. Keying on `postedAt`
 * makes the bucket a property of the advert instead, so a late discovery lands
 * on the day it belongs to.
 *
 * The trade-off: the most recent days keep filling in as postings are
 * discovered, so "today" always reads low. That is a visible, explainable
 * artefact, unlike a dip that looks like the market moving.
 *
 * @param {string} skill - the canonical skill name
 * @param {string} dateKey - a UTC `YYYY-MM-DD`
 * @returns {{ PK: string, SK: string }} the key
 */
export function skillCountKey(skill, dateKey) {
  return { PK: `SKILLCOUNT#${skill}`, SK: dateKey };
}

/**
 * The partition holding one skill's whole history.
 *
 * @param {string} skill - the canonical skill name
 * @returns {string} the partition key
 */
export function skillCountPartition(skill) {
  return `SKILLCOUNT#${skill}`;
}

/**
 * A source's run state.
 *
 * @param {string} source - the source slug
 * @returns {{ PK: string, SK: string }} the key
 */
export function sourceStateKey(source) {
  return { PK: `SOURCE#${source}`, SK: 'STATE' };
}

/**
 * The saved/applied/ignored state for one posting.
 *
 * @param {string} postingId - the posting id, `<source>:<externalId>`
 * @returns {{ PK: string, SK: string }} the key
 */
export function savedStateKey(postingId) {
  return { PK: `USER#${USER_ID}`, SK: `SAVED#${postingId}` };
}

/** The partition holding every saved state. */
export function savedStatePartition() {
  return `USER#${USER_ID}`;
}

/**
 * The posting id a saved-state sort key refers to.
 *
 * @param {string} sortKey - a `SAVED#<postingId>` sort key
 * @returns {string} the posting id
 */
export function postingIdFromSavedKey(sortKey) {
  return sortKey.replace(/^SAVED#/, '');
}

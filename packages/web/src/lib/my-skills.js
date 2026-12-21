// @ts-check

import { allSkills } from '@job-radar/core';

/**
 * The skills you say you have.
 *
 * Kept in `localStorage`, not in DynamoDB. The brief puts it there and it is the
 * right call: it is one person's list on one browser, it never needs to be read
 * by a Lambda, and storing it server-side would mean another API route and
 * another IAM grant for no gain.
 *
 * Everything here guards against `localStorage` throwing. It does, in practice:
 * Safari's private mode and a blocked-cookies setting both make `setItem` throw
 * a quota error, and a dashboard that white-screens because a preference could
 * not be saved is a bad trade for a list of skills.
 */

/** Where the list is kept. Namespaced, since a dev server is shared with other projects. */
export const STORAGE_KEY = 'job-radar.my-skills.v1';

/**
 * Read the list.
 *
 * Unknown skills are dropped rather than kept: the dictionary is the vocabulary
 * the postings are matched against, so a skill outside it can never match market
 * demand and would sit in the gaps panel forever looking like a bug. Dropping
 * them also sanitises anything hand-edited into localStorage.
 *
 * @param {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} [storage] - injected for tests
 * @returns {string[]} the skills, in dictionary order
 */
export function readMySkills(storage = globalThis.localStorage) {
  /** @type {string | null} */
  let raw;
  try {
    raw = storage?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return [];
  }
  if (!raw) {
    return [];
  }

  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }

  const known = new Set(allSkills());
  const mine = new Set(parsed.filter((skill) => typeof skill === 'string' && known.has(skill)));
  return allSkills().filter((skill) => mine.has(skill));
}

/**
 * Write the list.
 *
 * @param {string[]} skills - the skills to keep
 * @param {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} [storage] - injected for tests
 * @returns {boolean} whether it was saved
 */
export function writeMySkills(skills, storage = globalThis.localStorage) {
  const known = new Set(allSkills());
  const mine = allSkills().filter((skill) => skills.includes(skill) && known.has(skill));
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(mine));
    return true;
  } catch {
    // Private browsing, or storage disabled. The caller keeps the list in React
    // state either way, so this session still works; it just will not persist.
    return false;
  }
}

/**
 * Add or remove one skill, returning the new list.
 *
 * @param {string[]} skills - the current list
 * @param {string} skill - the skill to flip
 * @returns {string[]} the new list, in dictionary order
 */
export function toggleSkill(skills, skill) {
  const next = new Set(skills);
  if (next.has(skill)) {
    next.delete(skill);
  } else {
    next.add(skill);
  }
  return allSkills().filter((candidate) => next.has(candidate));
}

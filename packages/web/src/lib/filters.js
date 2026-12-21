// @ts-check

import { SENIORITY_LEVELS } from '@job-radar/core';

/**
 * Filtering the postings table.
 *
 * All of it happens in the browser. The whole published document is a couple of
 * thousand rows at most, which is nothing to filter in memory, and doing it here
 * means no query API, no indexes and no cost — the same reasoning that keeps the
 * rest of the dashboard on static JSON.
 *
 * Every function here is pure and takes the data as an argument, so the filter
 * behaviour is tested directly rather than through the UI.
 */

/** The filter state, with every field optional. */
export const EMPTY_FILTERS = /** @type {const} */ ({
  text: '',
  skills: [],
  cities: [],
  sources: [],
  seniorities: [],
  companies: [],
  remoteOnly: false,
  hideIgnored: true,
});

/**
 * @typedef {object} Filters
 * @property {string} text - free text over title, company and description
 * @property {string[]} skills - skills a posting must have, all of them
 * @property {string[]} cities - cities, any of them
 * @property {string[]} sources - sources, any of them
 * @property {string[]} seniorities - seniority levels, any of them
 * @property {string[]} companies - companies, any of them
 * @property {boolean} remoteOnly - only postings that are remote
 * @property {boolean} hideIgnored - drop postings marked ignored
 */

/**
 * Does a posting match the free-text box?
 *
 * Matches on title, company, location and the published description. Splitting
 * on whitespace and requiring every word means "react bangalore" finds a React
 * job in Bangalore, which is how people actually type into a search box; a
 * single substring match would find nothing.
 *
 * @param {import('@job-radar/core').PublishedPosting} posting - the posting
 * @param {string} text - the search text
 * @returns {boolean} whether it matches
 */
export function matchesText(posting, text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return true;
  }

  const haystack = [posting.title, posting.company, posting.location, posting.description]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return words.every((word) => haystack.includes(word));
}

/**
 * Apply the filters.
 *
 * Skills are AND-ed and everything else is OR-ed within its own field. That
 * asymmetry is deliberate: picking React and AWS means "jobs wanting both",
 * which is the question worth asking of a skills radar, while picking Bangalore
 * and Pune means "either city", because nobody works in two cities.
 *
 * @param {import('@job-radar/core').PublishedPosting[]} postings - every posting
 * @param {Filters} filters - the current filters
 * @param {Map<string, import('@job-radar/core').SavedState>} [savedByPostingId] - saved state
 * @returns {import('@job-radar/core').PublishedPosting[]} the matching postings
 */
export function filterPostings(postings, filters, savedByPostingId = new Map()) {
  const wanted = new Set(filters.skills);
  const cities = new Set(filters.cities);
  const sources = new Set(filters.sources);
  const seniorities = new Set(filters.seniorities);
  const companies = new Set(filters.companies);

  return postings.filter((posting) => {
    if (filters.remoteOnly && !posting.remote) {
      return false;
    }
    if (filters.hideIgnored && savedByPostingId.get(posting.id)?.status === 'ignored') {
      return false;
    }
    if (sources.size > 0 && !sources.has(posting.source)) {
      return false;
    }
    if (companies.size > 0 && !companies.has(posting.company)) {
      return false;
    }
    if (cities.size > 0 && !(posting.city && cities.has(posting.city))) {
      return false;
    }
    if (seniorities.size > 0 && !(posting.seniority && seniorities.has(posting.seniority))) {
      return false;
    }
    if (wanted.size > 0) {
      const has = new Set(posting.skills);
      for (const skill of wanted) {
        if (!has.has(skill)) {
          return false;
        }
      }
    }
    return matchesText(posting, filters.text);
  });
}

/**
 * How many filters are active, for the "clear filters" affordance.
 *
 * `hideIgnored` is not counted: it is on by default, so counting it would show
 * "1 filter" on an untouched dashboard.
 *
 * @param {Filters} filters - the current filters
 * @returns {number} the count
 */
export function activeFilterCount(filters) {
  return (
    (filters.text.trim() ? 1 : 0) +
    filters.skills.length +
    filters.cities.length +
    filters.sources.length +
    filters.seniorities.length +
    filters.companies.length +
    (filters.remoteOnly ? 1 : 0)
  );
}

/**
 * The values each dropdown should offer, taken from the data itself.
 *
 * Built from the postings rather than from a fixed list so the filters never
 * offer a city with no jobs in it, and so a new source needs no change here.
 * Skills are ordered by how many postings mention them, because a filter list
 * sorted alphabetically buries the ones worth picking.
 *
 * @param {import('@job-radar/core').PublishedPosting[]} postings - every posting
 * @returns {{ skills: string[], cities: string[], sources: string[], seniorities: string[], companies: string[] }} the options
 */
export function filterOptions(postings) {
  /** @type {Map<string, number>} */
  const skillCounts = new Map();
  /** @type {Set<string>} */
  const cities = new Set();
  /** @type {Set<string>} */
  const sources = new Set();
  /** @type {Set<string>} */
  const seniorities = new Set();
  /** @type {Set<string>} */
  const companies = new Set();

  for (const posting of postings) {
    for (const skill of posting.skills) {
      skillCounts.set(skill, (skillCounts.get(skill) ?? 0) + 1);
    }
    if (posting.city) {
      cities.add(posting.city);
    }
    if (posting.seniority) {
      seniorities.add(posting.seniority);
    }
    sources.add(posting.source);
    if (posting.company) {
      companies.add(posting.company);
    }
  }

  return {
    skills: [...skillCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([skill]) => skill),
    cities: [...cities].sort((a, b) => a.localeCompare(b)),
    sources: [...sources].sort((a, b) => a.localeCompare(b)),
    // Seniority sorts by level, not alphabetically: "junior, mid, senior" reads
    // as a scale and "junior, mid, senior, staff" sorted by name does not.
    // SENIORITY_LEVELS comes from core, so the dashboard cannot drift from the
    // levels the extractor actually produces — an earlier draft of this file
    // invented "intern", "principal" and "manager", none of which exist.
    seniorities: SENIORITY_LEVELS.filter((level) => seniorities.has(level)),
    companies: [...companies].sort((a, b) => a.localeCompare(b)),
  };
}

// @ts-check

import { skillCategory } from '@job-radar/core';

/**
 * Your skills against what the market is asking for.
 *
 * The question this panel answers is "what is being asked for that I have not
 * got", which is only useful if it is ranked by how much it is being asked for.
 * So a gap is a skill with demand above a floor that is not on your list, sorted
 * by demand.
 *
 * Demand is taken from the trends document's `total` — the number of postings in
 * the window mentioning the skill — rather than recomputed from the postings
 * table, because the table is capped at `POSTING_LIMIT` and the trends document
 * is not. Using the table would quietly under-count once there are more postings
 * than the cap.
 */

/** How many days of history a gap row's sparkline shows. */
export const SPARKLINE_DAYS = 30;

/**
 * @typedef {object} Gap
 * @property {string} skill - the skill
 * @property {number} demand - postings in the window asking for it
 * @property {number} share - demand as a fraction of the busiest skill
 * @property {number | null} change30d - the trend, if the window is long enough
 * @property {string} category - the dictionary category, for grouping
 * @property {boolean} mine - whether it is on your list
 * @property {import('@job-radar/core').TrendPoint[]} series - the recent daily counts
 */

/**
 * Rank every skill by demand, marking which are yours.
 *
 * @param {import('@job-radar/core').TrendsDocument} trends - the trends document
 * @param {string[]} mySkills - the skills you have
 * @returns {Gap[]} every skill, most in demand first
 */
export function rankSkills(trends, mySkills) {
  const mine = new Set(mySkills);
  const busiest = trends.skills.reduce((most, skill) => Math.max(most, skill.total), 0);

  return [...trends.skills]
    .sort((a, b) => b.total - a.total || a.skill.localeCompare(b.skill))
    .map((skill) => ({
      skill: skill.skill,
      demand: skill.total,
      // Guarded: an empty or all-zero trends document would divide by zero, and
      // the dashboard is expected to render on a fresh install with no data.
      share: busiest > 0 ? skill.total / busiest : 0,
      change30d: skill.change30d,
      category: skillCategory(skill.skill) ?? 'other',
      mine: mine.has(skill.skill),
      // The tail only: a gap row is a few millimetres tall and 90 days of daily
      // counts in it is a smear, not a shape.
      series: skill.series.slice(-SPARKLINE_DAYS),
    }));
}

/**
 * The gaps: in demand, and not yours.
 *
 * @param {import('@job-radar/core').TrendsDocument} trends - the trends document
 * @param {string[]} mySkills - the skills you have
 * @param {object} [options] - tuning
 * @param {number} [options.minDemand] - ignore skills asked for fewer times than this;
 *   zero demand is excluded whatever this is set to, since a skill nobody has
 *   asked for is not a gap — with `minDemand: 0` every unknown skill in the
 *   dictionary would otherwise be offered as something to learn
 * @param {number} [options.limit] - how many to return
 * @returns {Gap[]} the gaps, biggest first
 */
export function findGaps(trends, mySkills, { minDemand = 2, limit = 12 } = {}) {
  return rankSkills(trends, mySkills)
    .filter((entry) => !entry.mine && entry.demand > 0 && entry.demand >= minDemand)
    .slice(0, limit);
}

/**
 * The skills you have that the market is also asking for, biggest first.
 *
 * The encouraging half of the same calculation, and the half that tells you
 * which of your skills to lead with.
 *
 * @param {import('@job-radar/core').TrendsDocument} trends - the trends document
 * @param {string[]} mySkills - the skills you have
 * @param {object} [options] - tuning
 * @param {number} [options.limit] - how many to return
 * @returns {Gap[]} your skills that are in demand
 */
export function findStrengths(trends, mySkills, { limit = 12 } = {}) {
  return rankSkills(trends, mySkills)
    .filter((entry) => entry.mine && entry.demand > 0)
    .slice(0, limit);
}

/**
 * How many of your skills the market never mentions.
 *
 * Not shown as a gap — it is not something to learn — but worth a line, because
 * a list of skills nobody is asking for is itself a finding.
 *
 * @param {import('@job-radar/core').TrendsDocument} trends - the trends document
 * @param {string[]} mySkills - the skills you have
 * @returns {string[]} your skills with no demand in the window
 */
export function unaskedSkills(trends, mySkills) {
  const demanded = new Set(
    trends.skills.filter((skill) => skill.total > 0).map((skill) => skill.skill),
  );
  return mySkills.filter((skill) => !demanded.has(skill));
}

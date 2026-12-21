// @ts-check

import { normalizeForMatching } from '../text.js';

/** Seniority buckets, from least to most senior, plus the unknown case. */
export const SENIORITY_LEVELS = /** @type {const} */ ([
  'junior',
  'mid',
  'senior',
  'staff',
  'unknown',
]);

/** @typedef {(typeof SENIORITY_LEVELS)[number]} Seniority */

/**
 * Title patterns, checked in order of decreasing seniority so that
 * "Senior Staff Engineer" resolves to staff rather than senior.
 *
 * `lead` is deliberately not a bare word: "Lead Generation Specialist" is not
 * an engineering lead, so it only counts next to an engineering noun or at the
 * very end of the title.
 *
 * @type {ReadonlyArray<{ level: Seniority, pattern: RegExp }>}
 */
const TITLE_PATTERNS = [
  {
    level: 'staff',
    pattern:
      /(?<![a-z])(?:staff|principal|distinguished|fellow|architect)(?![a-z])|(?<![a-z])(?:tech|technical|team|engineering|dev|development)\s+lead(?:s|er)?(?![a-z])|(?<![a-z])lead\s+(?:engineer|developer|architect|sde|software|programmer)|(?<![a-z])lead$/,
  },
  {
    level: 'senior',
    pattern:
      /(?<![a-z])(?:senior|snr)(?![a-z])|(?<![a-z])sr\.?(?![a-z])|(?<![a-z])sde\s*(?:ii|iii|2|3)(?![a-z0-9])/,
  },
  {
    level: 'junior',
    pattern:
      /(?<![a-z])(?:junior|graduate|trainee|fresher|apprentice)(?![a-z])|(?<![a-z])jr\.?(?![a-z])|(?<![a-z])intern(?:ship)?(?![a-z])|(?<![a-z])entry[\s-]level(?![a-z])/,
  },
  {
    level: 'mid',
    pattern:
      /(?<![a-z])mid[\s-]?(?:level|senior)?(?![a-z])|(?<![a-z])intermediate(?![a-z])|(?<![a-z])sde\s*(?:i|1)(?![a-z0-9])/,
  },
];

/**
 * The years-of-experience bar a posting sets.
 *
 * From each mention we take the lower bound ("3-5 years" -> 3), then across
 * mentions we take the largest: a posting asking for "5+ years overall and 2+
 * years with React" is pitched at the five-year mark, so the minimum would
 * under-read it.
 *
 * @param {string} text - normalised text
 * @returns {number | null} years of experience, or null when not stated
 */
export function yearsOfExperience(text) {
  const pattern =
    /(?<!\d)(\d{1,2})(?!\d)\s*(?:\+|plus)?\s*(?:-|to)?\s*(?:(?<!\d)(\d{1,2})(?!\d))?\s*(?:\+)?\s*(?:years?|yrs?)(?![a-z])/g;

  /** @type {number[]} */
  const lowerBounds = [];
  for (const match of text.matchAll(pattern)) {
    const low = Number.parseInt(match[1] ?? '', 10);
    if (Number.isFinite(low) && low >= 0 && low <= 40) {
      lowerBounds.push(low);
    }
  }

  if (lowerBounds.length === 0) {
    return null;
  }
  return Math.max(...lowerBounds);
}

/**
 * Map a years-of-experience figure onto a seniority bucket.
 *
 * Staff is never inferred from years: it is a scope and influence level, not a
 * tenure, and inferring it from "10+ years" would be wrong more often than
 * right.
 *
 * @param {number} years - years of experience
 * @returns {Seniority} the matching bucket
 */
function seniorityFromYears(years) {
  if (years <= 1) {
    return 'junior';
  }
  if (years <= 4) {
    return 'mid';
  }
  return 'senior';
}

/**
 * Detect the seniority a posting is pitched at.
 *
 * The title is the strong signal and is checked first. Only when the title says
 * nothing does the description's years-of-experience requirement get a vote,
 * because description text is full of phrases ("lead the team", "senior
 * stakeholders") that describe the work rather than the level.
 *
 * @param {object} input - posting fields
 * @param {string | null | undefined} [input.title] - job title
 * @param {string | null | undefined} [input.description] - job description
 * @returns {Seniority} the detected level, or "unknown"
 */
export function detectSeniority({ title, description }) {
  const normalizedTitle = typeof title === 'string' ? normalizeForMatching(title) : '';

  for (const { level, pattern } of TITLE_PATTERNS) {
    if (pattern.test(normalizedTitle)) {
      return level;
    }
  }

  if (typeof description === 'string' && description.trim() !== '') {
    const years = yearsOfExperience(normalizeForMatching(description));
    if (years !== null) {
      return seniorityFromYears(years);
    }
  }

  return 'unknown';
}

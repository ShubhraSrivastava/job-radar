// @ts-check

import {
  MAX_DESCRIPTION_LENGTH,
  defaultDictionary,
  detectSeniority,
  detectWorkMode,
  expiresAfterDays,
  extractSkills,
  postingId,
  postingSchema,
  remoteFromWorkMode,
  tidy,
  truncate,
} from '@job-radar/core';

import { cityFromLocation } from './location.js';

/** How long a posting stays in DynamoDB, per DESIGN.md. */
export const POSTING_TTL_DAYS = 90;

/**
 * @typedef {object} RawPosting
 * @property {string} source - source slug
 * @property {string} externalId - the source's own identifier
 * @property {string} title - job title
 * @property {string} company - hiring company
 * @property {string} location - location as the source states it
 * @property {string} description - plain-text description
 * @property {string} url - public posting URL
 * @property {string} postedAt - ISO 8601 instant with offset
 * @property {import('@job-radar/core').Salary | null} [salary] - pay, when quoted
 * @property {import('@job-radar/core').WorkMode} [workModeHint] - the source's own answer, when it gives one
 * @property {boolean} [descriptionTruncatedBySource] - whether the source cut the text short
 */

/**
 * Turn one source's raw posting into the normalized, validated shape.
 *
 * Every adapter funnels through here so that "normalized" means the same thing
 * for all three: the same id scheme, the same seniority and skill detection over
 * the same text, and one zod gate at the end. An adapter's job is reduced to
 * mapping its API's field names onto `RawPosting`.
 *
 * @param {RawPosting} raw - the mapped posting
 * @param {object} deps - injected dependencies
 * @param {Date} deps.now - the fetch instant
 * @param {import('@job-radar/core').CompiledDictionary} [deps.dictionary] - compiled skills dictionary
 * @returns {import('@job-radar/core').Posting} the validated posting
 * @throws {Error} when the result does not satisfy `postingSchema`
 */
export function buildPosting(raw, { now, dictionary = defaultDictionary }) {
  const title = tidy(raw.title);
  const location = tidy(raw.location);
  const fullDescription = tidy(raw.description);
  const description = truncate(fullDescription, MAX_DESCRIPTION_LENGTH);

  // Skills and seniority are read from title and description together: plenty of
  // Indian postings put the stack in the title ("Senior React Native Engineer")
  // and nowhere else, and Adzuna's 500-character descriptions make the title the
  // better signal rather than a supplementary one.
  //
  // Read from the FULL description, not the stored one. Greenhouse adverts run
  // past 4000 characters and the requirements list — which is where the stack is
  // named — sits near the end, so measuring the truncated copy would drop
  // precisely the skills we are trying to count. The 4000-character cap is a
  // storage decision about DynamoDB item size; it should not decide what the
  // market is asking for.
  const searchText = `${title}. ${fullDescription}`;

  const workMode =
    raw.workModeHint ?? detectWorkMode({ title, description: fullDescription, location });

  const candidate = {
    id: postingId(raw.source, raw.externalId),
    source: raw.source,
    externalId: String(raw.externalId),
    title,
    company: tidy(raw.company),
    location,
    city: cityFromLocation(location),
    remote: remoteFromWorkMode(workMode),
    workMode,
    seniority: detectSeniority({ title, description: fullDescription }),
    salary: raw.salary ?? null,
    description,
    descriptionTruncatedBySource: raw.descriptionTruncatedBySource ?? false,
    skills: extractSkills(searchText, { dictionary }),
    url: raw.url,
    postedAt: raw.postedAt,
    fetchedAt: now.toISOString(),
    expiresAt: expiresAfterDays(POSTING_TTL_DAYS, now),
  };

  const result = postingSchema.safeParse(candidate);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue?.path.length ? issue.path.join('.') : '(root)';
    throw new Error(
      `${raw.source} posting ${raw.externalId} is not normalizable: ${where} ${issue?.message ?? 'failed validation'}`,
    );
  }
  return result.data;
}

/**
 * An ISO instant with an offset, or null when the input is not a usable date.
 *
 * Sources disagree about time: Greenhouse sends `2026-11-09T23:33:51-05:00`,
 * Lever sends epoch milliseconds, Adzuna sends a naive `2026-12-01T09:12:44Z`.
 * `instantSchema` requires an explicit offset, so everything is converted to
 * UTC here rather than in three places.
 *
 * @param {string | number | null | undefined} value - the source's date value
 * @returns {string | null} an ISO 8601 UTC instant, or null
 */
export function toInstant(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const date = typeof value === 'number' ? new Date(value) : new Date(String(value));
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString();
}

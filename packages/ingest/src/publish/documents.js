// @ts-check

import {
  DATA_CONTRACT_VERSION,
  MAX_PUBLISHED_DESCRIPTION_LENGTH,
  dateKeyRange,
  metaDocumentSchema,
  postingsDocumentSchema,
  toDateKey,
  trendsDocumentSchema,
  truncate,
} from '@job-radar/core';

/**
 * Building the three documents the dashboard reads.
 *
 * Each is validated against its schema before it is published. The frontend has
 * no recourse if a document is malformed — it is a static file on a CDN — so the
 * only place to catch it is here, before it is written.
 */

/** How many days each skill's 30-day change compares. */
const CHANGE_WINDOW_DAYS = 30;

/**
 * @param {Date} now - the run instant
 * @returns {{ contractVersion: number, generatedAt: string }} the shared envelope
 */
function envelope(now) {
  return { contractVersion: DATA_CONTRACT_VERSION, generatedAt: now.toISOString() };
}

/**
 * Validate a document, naming what is wrong.
 *
 * @template {import('zod').ZodType} S
 * @param {S} schema - the document's schema
 * @param {unknown} document - the built document
 * @param {string} name - the file name, for the error
 * @returns {import('zod').infer<S>} the validated document
 * @throws {Error} when the document does not satisfy its contract
 */
function validate(schema, document, name) {
  const result = schema.safeParse(document);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue?.path.length ? issue.path.join('.') : '(root)';
    throw new Error(`${name} is invalid: ${where} ${issue?.message ?? 'failed validation'}`);
  }
  return result.data;
}

/**
 * `postings.json`.
 *
 * Descriptions are cut to 600 characters here and not before: DynamoDB keeps
 * 4000 so a later feature (the resume matcher, say) still has something to work
 * with, while the browser downloads a tenth of that.
 *
 * @param {import('@job-radar/core').Posting[]} postings - newest first
 * @param {object} options - options
 * @param {Date} options.now - the run instant
 * @returns {import('@job-radar/core').PostingsDocument} the document
 */
export function buildPostingsDocument(postings, { now }) {
  const published = postings.map((posting) => ({
    ...posting,
    description: truncate(posting.description, MAX_PUBLISHED_DESCRIPTION_LENGTH),
  }));

  return validate(
    postingsDocumentSchema,
    { ...envelope(now), count: published.length, postings: published },
    'postings.json',
  );
}

/**
 * The change over the last 30 days, as a ratio.
 *
 * Null rather than zero when there is nothing to compare against: a skill first
 * seen last week has no 30-day history, and reporting "0% change" would state
 * something we do not know. Null when the earlier period is empty too, since
 * dividing by zero would make every new skill look infinitely hot.
 *
 * @param {number[]} counts - daily counts, oldest first
 * @returns {number | null} the ratio, or null
 */
export function changeRatio(counts) {
  if (counts.length < CHANGE_WINDOW_DAYS * 2) {
    return null;
  }
  const recent = counts.slice(-CHANGE_WINDOW_DAYS).reduce((sum, n) => sum + n, 0);
  const earlier = counts
    .slice(-CHANGE_WINDOW_DAYS * 2, -CHANGE_WINDOW_DAYS)
    .reduce((sum, n) => sum + n, 0);

  if (earlier === 0) {
    return null;
  }
  return (recent - earlier) / earlier;
}

/**
 * `trends.json`.
 *
 * The series is dense: a day on which a skill was not mentioned is an explicit
 * zero. A sparse series would let a charting library join two distant points
 * with a straight line and invent a trend across a gap.
 *
 * @param {Map<string, Map<string, number>>} countsBySkill - skill to (date key to count)
 * @param {object} options - options
 * @param {number} options.windowDays - how many days the series covers
 * @param {Date} options.now - the run instant
 * @returns {import('@job-radar/core').TrendsDocument} the document
 */
export function buildTrendsDocument(countsBySkill, { windowDays, now }) {
  const dates = dateKeyRange(windowDays, now);

  const skills = [...countsBySkill.entries()]
    .map(([skill, counts]) => {
      const series = dates.map((date) => ({ date, count: counts.get(date) ?? 0 }));
      const values = series.map((point) => point.count);
      return {
        skill,
        total: values.reduce((sum, n) => sum + n, 0),
        change30d: changeRatio(values),
        series,
      };
    })
    // A skill nobody asked for in the whole window is noise in a 116-entry file.
    .filter((trend) => trend.total > 0)
    .sort((a, b) => b.total - a.total || a.skill.localeCompare(b.skill));

  return validate(trendsDocumentSchema, { ...envelope(now), windowDays, skills }, 'trends.json');
}

/**
 * One source's published status.
 *
 * @param {import('./documents.js').SourceStateInput} state - the stored state
 * @returns {import('@job-radar/core').SourceStatus} the status
 */
function sourceStatus(state) {
  const status = statusOf(state);

  return {
    source: state.source,
    lastSuccessAt: state.lastSuccessAt,
    lastRunCount: state.lastRunCount,
    status,
    // Truncated because this is published to the web, and an unbounded error
    // message is an unbounded amount of our internals on a public CDN. A
    // switched-off source publishes no error even if it failed before it was
    // switched off: that message describes a run nobody is waiting on.
    ...(state.lastError && status !== 'disabled' ? { error: truncate(state.lastError, 500) } : {}),
    // Published only when there is something to say. `ok` with a count means the
    // source ran but an endpoint behind it did not answer — one company's board
    // being retired, most likely — which is otherwise invisible here.
    ...(status === 'ok' && state.lastFailedRequests
      ? { failedRequests: state.lastFailedRequests }
      : {}),
  };
}

/**
 * @typedef {object} SourceStateInput
 * @property {string} source - the source slug
 * @property {string | null} lastSuccessAt - ISO instant of the last success
 * @property {number} lastRunCount - postings on that run
 * @property {string | null} lastError - the last failure's message
 * @property {boolean} [enabled] - false when the source is switched off in config
 * @property {number} [lastFailedRequests] - requests tolerated on the last good run
 */

/**
 * Which of the four statuses a source is in.
 *
 * `disabled` is checked first and on its own: a source that is switched off has
 * never been asked to run, so whatever its stored state says is history, not a
 * fault. Reporting it as `failed` — which is what this did before — tells you
 * something is broken when you are the one who broke it on purpose.
 *
 * @param {SourceStateInput} state - the stored state
 * @returns {import('@job-radar/core').SourceStatus['status']} the status
 */
function statusOf(state) {
  if (state.enabled === false) {
    return 'disabled';
  }
  if (state.lastSuccessAt === null) {
    return 'failed';
  }
  return state.lastError ? 'stale' : 'ok';
}

/**
 * `meta.json`.
 *
 * @param {SourceStateInput[]} states - one per configured source
 * @param {object} options - options
 * @param {Date} options.now - the run instant
 * @returns {import('@job-radar/core').MetaDocument} the document
 */
export function buildMetaDocument(states, { now }) {
  const sources = states.map(sourceStatus).sort((a, b) => a.source.localeCompare(b.source));

  return validate(metaDocumentSchema, { ...envelope(now), sources }, 'meta.json');
}

/**
 * The date key window a trends document covers.
 *
 * @param {number} windowDays - how many days
 * @param {Date} now - the end of the window
 * @returns {{ from: string, to: string }} the inclusive bounds
 */
export function trendWindow(windowDays, now) {
  const dates = dateKeyRange(windowDays, now);
  return { from: /** @type {string} */ (dates[0]), to: toDateKey(now) };
}

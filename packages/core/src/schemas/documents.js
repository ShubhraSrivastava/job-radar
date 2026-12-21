// @ts-check

import { z } from 'zod';

import { DATA_CONTRACT_VERSION } from '../version.js';
import { instantSchema, publishedPostingSchema, sourceSlugSchema } from './posting.js';

/**
 * Schemas for the three JSON documents the publisher writes to S3, plus the
 * saved-state record the API Lambda reads and writes.
 *
 * Like the posting schemas these strip unknown keys rather than rejecting them,
 * so an older dashboard keeps working against newer data.
 */

/** A `YYYY-MM-DD` date key, always UTC. */
export const dateKeySchema = z.iso.date();

/** Fields every published document carries. */
const documentEnvelope = {
  contractVersion: z.int().positive(),
  generatedAt: instantSchema,
};

/** `postings.json`: the postings the dashboard filters in the browser. */
export const postingsDocumentSchema = z.object({
  ...documentEnvelope,
  count: z.int().nonnegative(),
  postings: z.array(publishedPostingSchema),
});

/** One point on a skill's trend line. */
export const trendPointSchema = z.object({
  date: dateKeySchema,
  count: z.int().nonnegative(),
});

/** One skill's trend over the window. */
export const skillTrendSchema = z.object({
  skill: z.string().min(1),
  total: z.int().nonnegative(),
  /**
   * Change over the last 30 days as a ratio: 0.5 is +50%, -0.25 is -25%, and
   * null means there is no earlier period to compare against. A ratio rather
   * than a percentage so the frontend decides how to format it.
   */
  change30d: z.number().nullable(),
  series: z.array(trendPointSchema),
});

/** `trends.json`: skill demand over time. */
export const trendsDocumentSchema = z.object({
  ...documentEnvelope,
  windowDays: z.int().positive(),
  skills: z.array(skillTrendSchema),
});

/**
 * How a source is doing.
 *
 * - `ok`: the last run succeeded.
 * - `stale`: the last run failed, so the data shown is the previous good run's.
 * - `failed`: the source has never succeeded, so there is nothing to show.
 * - `disabled`: switched off in `config/sources.json`, so it was never asked to
 *   run. Distinct from `failed` on purpose: a source you turned off yourself is
 *   not a fault, and a panel that calls it one trains you to ignore the panel.
 */
export const SOURCE_STATUSES = /** @type {const} */ (['ok', 'stale', 'failed', 'disabled']);

/** One source's health, as shown by the dashboard's status indicator. */
export const sourceStatusSchema = z.object({
  source: sourceSlugSchema,
  lastSuccessAt: instantSchema.nullable(),
  lastRunCount: z.int().nonnegative(),
  status: z.enum(SOURCE_STATUSES),
  error: z.string().max(500).optional(),
  /**
   * Requests the source tolerated on its last good run.
   *
   * A source made of several independent endpoints — Greenhouse is seven
   * company boards — can succeed with one of them dead, and one company's jobs
   * then vanish from the dashboard with nothing to show for it. `ok` with a
   * non-zero count is the panel's way of saying "working, but not whole".
   */
  failedRequests: z.int().nonnegative().optional(),
});

/** `meta.json`: per-source freshness and status. */
export const metaDocumentSchema = z.object({
  ...documentEnvelope,
  sources: z.array(sourceStatusSchema),
});

/** What the user has done with a posting. */
export const SAVED_STATUSES = /** @type {const} */ (['saved', 'applied', 'ignored']);

/** A saved-state record, the only thing the API Lambda touches. */
export const savedStateSchema = z.object({
  postingId: z.string().min(1),
  status: z.enum(SAVED_STATUSES),
  note: z.string().max(2000).nullable(),
  updatedAt: instantSchema,
});

/** @typedef {z.infer<typeof postingsDocumentSchema>} PostingsDocument */
/** @typedef {z.infer<typeof trendsDocumentSchema>} TrendsDocument */
/** @typedef {z.infer<typeof metaDocumentSchema>} MetaDocument */
/** @typedef {z.infer<typeof sourceStatusSchema>} SourceStatus */
/** @typedef {z.infer<typeof trendPointSchema>} TrendPoint */
/** @typedef {z.infer<typeof skillTrendSchema>} SkillTrend */
/** @typedef {z.infer<typeof savedStateSchema>} SavedState */

/**
 * Parse a published document and confirm this build understands its contract
 * version.
 *
 * Validating the shape is not enough on its own: a document whose shape still
 * parses but whose meaning changed is exactly the case `contractVersion`
 * exists to catch.
 *
 * @template T
 * @param {z.ZodType<T>} schema - the document schema
 * @param {unknown} data - the parsed JSON
 * @returns {{ ok: true, data: T } | { ok: false, reason: string }} the document, or why it was rejected
 */
export function parseDocument(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    const first = result.error.issues[0];
    const where = first?.path.length ? ` at ${first.path.join('.')}` : '';
    return { ok: false, reason: `invalid document${where}: ${first?.message ?? 'unknown error'}` };
  }

  const version = /** @type {{ contractVersion?: unknown }} */ (result.data).contractVersion;
  if (typeof version === 'number' && version > DATA_CONTRACT_VERSION) {
    return {
      ok: false,
      reason: `document contract version ${version} is newer than this build's ${DATA_CONTRACT_VERSION}`,
    };
  }

  return { ok: true, data: result.data };
}

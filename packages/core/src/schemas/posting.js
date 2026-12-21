// @ts-check

import { z } from 'zod';

import { WORK_MODES } from '../detect/remote.js';
import { SALARY_PERIODS } from '../detect/salary.js';
import { SENIORITY_LEVELS } from '../detect/seniority.js';

/**
 * Schemas for the normalized posting.
 *
 * These objects **strip** unknown keys rather than rejecting them. The
 * dashboard reads JSON that a newer publisher may have written, and a reader
 * that rejects an added field would break on every forward-compatible change.
 * Breaking changes are handled by `DATA_CONTRACT_VERSION` instead.
 */

/** Maximum description length stored in DynamoDB. */
export const MAX_DESCRIPTION_LENGTH = 4000;

/** Maximum description length republished in `postings.json`. */
export const MAX_PUBLISHED_DESCRIPTION_LENGTH = 600;

/** A source slug: lowercase, hyphen-separated. */
export const sourceSlugSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'source must be a lowercase slug');

/**
 * A posting id: `<source slug>:<the source's own identifier>`.
 *
 * Bounded and shape-checked because this arrives from the browser in a URL path
 * and ends up in a DynamoDB sort key. Without it, `PUT /saved/<anything>` writes
 * `SAVED#<anything>` — a path-shaped id, five thousand characters, or a single
 * space — into the user's partition, and nothing downstream ever notices.
 *
 * The external part allows what the three live sources actually emit: Adzuna and
 * Greenhouse numeric ids, Lever UUIDs. It is deliberately a little wider than
 * that, so a fourth source does not need a schema change, and nowhere near wide
 * enough to accept arbitrary input.
 */
export const postingIdSchema = z
  .string()
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*:[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/,
    'posting id must be <source>:<externalId>',
  );

/** Pay, as quoted by the posting. Figures are never converted between periods. */
export const salarySchema = z.object({
  min: z.number().positive().nullable(),
  max: z.number().positive().nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/, 'currency must be an ISO 4217 code'),
  period: z.enum(SALARY_PERIODS),
});

/** An ISO 8601 instant, with `Z` or an explicit offset. */
export const instantSchema = z.iso.datetime({ offset: true });

/** The posting object before the id-consistency check is attached. */
const basePostingObject = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*:.+$/, 'id must be "<source>:<externalId>"'),
  source: sourceSlugSchema,
  externalId: z.string().min(1).max(200),
  title: z.string().min(1).max(300),
  company: z.string().min(1).max(200),
  location: z.string().max(200),
  city: z.string().max(100).nullable(),
  remote: z.boolean().nullable(),
  /**
   * The three-way answer, kept because Lever states it outright in
   * `workplaceType`. `remote` above is this flattened for filtering.
   */
  workMode: z.enum(WORK_MODES).default('unknown'),
  seniority: z.enum(SENIORITY_LEVELS),
  salary: salarySchema.nullable(),
  description: z.string().max(MAX_DESCRIPTION_LENGTH),
  /**
   * True when the source itself cut the description short, as Adzuna does at
   * 500 characters. Skills are read out of the description, so a truncated one
   * yields fewer of them — not because the job wants fewer, but because we
   * cannot see the rest of the advert. Recorded so the dashboard can say so
   * rather than quietly under-counting that source.
   */
  descriptionTruncatedBySource: z.boolean().default(false),
  skills: z.array(z.string().min(1)).max(100),
  url: z.url(),
  postedAt: instantSchema,
  fetchedAt: instantSchema,
  expiresAt: z.int().positive(),
});

/**
 * `id` must be exactly `<source>:<externalId>`.
 *
 * The id is the deduplication key, so a mismatch would let the same posting in
 * twice under two ids and double-count its skills. Checking it here means a
 * buggy adapter fails at the boundary instead of corrupting the table.
 *
 * @param {{ id: string, source: string, externalId: string }} posting - candidate posting
 * @returns {boolean} true when the id is consistent with source and externalId
 */
function idMatchesParts(posting) {
  return posting.id === `${posting.source}:${posting.externalId}`;
}

const ID_MISMATCH = {
  message: 'id must equal `${source}:${externalId}`',
  path: ['id'],
};

/** A posting as stored in DynamoDB. */
export const postingSchema = basePostingObject.refine(idMatchesParts, ID_MISMATCH);

/** A posting as republished in `postings.json`, with a shorter description. */
export const publishedPostingSchema = basePostingObject
  .extend({ description: z.string().max(MAX_PUBLISHED_DESCRIPTION_LENGTH) })
  .refine(idMatchesParts, ID_MISMATCH);

/** @typedef {z.infer<typeof postingSchema>} Posting */
/** @typedef {z.infer<typeof publishedPostingSchema>} PublishedPosting */
/** @typedef {z.infer<typeof salarySchema>} Salary */

/**
 * Build the deterministic id for a posting.
 *
 * Deterministic because the whole pipeline's idempotency rests on it: the same
 * posting fetched on any day, by any worker, must produce the same id so that
 * the conditional write recognises it as already present.
 *
 * @param {string} source - source slug
 * @param {string | number} externalId - the source's own identifier
 * @returns {string} the posting id
 */
export function postingId(source, externalId) {
  return `${source}:${externalId}`;
}

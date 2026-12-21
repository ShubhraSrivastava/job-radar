// @ts-check

import { z } from 'zod';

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
  seniority: z.enum(SENIORITY_LEVELS),
  salary: salarySchema.nullable(),
  description: z.string().max(MAX_DESCRIPTION_LENGTH),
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

// @ts-check

import { z } from 'zod';

/**
 * Schema for `config/sources.json`.
 *
 * Strict objects here, unlike the published-document schemas: this file is
 * hand-edited, so a mistyped key is a mistake to report rather than a
 * forward-compatible addition to tolerate. Silently ignoring `boardz` would
 * mean a source quietly fetching nothing.
 */

/** Country codes the Adzuna search endpoint accepts, from its OpenAPI spec. */
export const ADZUNA_COUNTRIES = /** @type {const} */ ([
  'gb',
  'us',
  'at',
  'au',
  'be',
  'br',
  'ca',
  'ch',
  'de',
  'es',
  'fr',
  'in',
  'it',
  'mx',
  'nl',
  'nz',
  'pl',
  'sg',
  'za',
]);

const defaultsSchema = z.strictObject({
  timeoutMs: z.int().positive().max(60_000).default(15_000),
  maxRetries: z.int().nonnegative().max(8).default(3),
  minIntervalMs: z.int().nonnegative().max(60_000).default(1100),
  maxDaysOld: z.int().positive().max(365).default(7),
});

const adzunaQuerySchema = z.strictObject({
  what: z.string().min(1).max(200),
  where: z.string().min(1).max(200).optional(),
  maxDaysOld: z.int().positive().max(365).optional(),
});

const adzunaSourceSchema = z.strictObject({
  source: z.literal('adzuna'),
  enabled: z.boolean().default(true),
  country: z.enum(ADZUNA_COUNTRIES).default('in'),
  resultsPerPage: z.int().positive().max(50).default(50),
  maxPages: z.int().positive().max(20).default(5),
  queries: z.array(adzunaQuerySchema).min(1),
});

const boardSchema = z.strictObject({
  /** The company's slug as the board host spells it, from its careers URL. */
  token: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'board token must be a lowercase slug'),
  /** Display name, used when the API does not supply one. Greenhouse does; Lever does not. */
  company: z.string().min(1).max(200),
});

/**
 * Which postings to keep from a global board.
 *
 * Databricks posts 744 jobs, 48 of them in India. Fetching the board is one
 * request either way, so the filter is applied here rather than asking the API
 * for something it cannot do.
 */
const locationFilterSchema = z.enum(['india', 'none']).default('india');

const greenhouseSourceSchema = z.strictObject({
  source: z.literal('greenhouse'),
  enabled: z.boolean().default(true),
  locationFilter: locationFilterSchema,
  boards: z.array(boardSchema),
});

const leverSourceSchema = z.strictObject({
  source: z.literal('lever'),
  enabled: z.boolean().default(true),
  /** Lever pages with skip/limit; the API documents no maximum, so we pick one. */
  limit: z.int().positive().max(200).default(100),
  maxPages: z.int().positive().max(20).default(5),
  /** Boards on Lever's EU instance answer on api.eu.lever.co. */
  region: z.enum(['global', 'eu']).default('global'),
  locationFilter: locationFilterSchema,
  boards: z.array(boardSchema),
});

/** The whole sources file. */
export const sourcesConfigSchema = z.strictObject({
  version: z.int().positive(),
  // `prefault` rather than `default`: every field inside has its own default,
  // so an omitted `defaults` block should be *parsed* as `{}` and pick those up,
  // not substituted wholesale with a literal that would have to repeat them.
  defaults: defaultsSchema.prefault({}),
  locations: z.array(z.string().min(1)).default([]),
  sources: z
    .array(
      z.discriminatedUnion('source', [
        adzunaSourceSchema,
        greenhouseSourceSchema,
        leverSourceSchema,
      ]),
    )
    .min(1),
});

/** @typedef {z.infer<typeof sourcesConfigSchema>} SourcesConfig */
/** @typedef {z.infer<typeof adzunaSourceSchema>} AdzunaSourceConfig */
/** @typedef {z.infer<typeof greenhouseSourceSchema>} GreenhouseSourceConfig */
/** @typedef {z.infer<typeof leverSourceSchema>} LeverSourceConfig */

/**
 * Validate a parsed sources file.
 *
 * @param {unknown} data - the parsed JSON
 * @returns {SourcesConfig} the validated config
 * @throws {Error} when the config is malformed, naming the offending path
 */
export function parseSourcesConfig(data) {
  const result = sourcesConfigSchema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue?.path.length ? ` at ${issue.path.join('.')}` : '';
    throw new Error(`config/sources.json is invalid${where}: ${issue?.message ?? 'unknown error'}`);
  }
  if (new Set(result.data.sources.map((s) => s.source)).size !== result.data.sources.length) {
    throw new Error('config/sources.json is invalid: a source is listed more than once');
  }
  return result.data;
}

/**
 * The sources that are switched on.
 *
 * @param {SourcesConfig} config - the validated config
 * @returns {SourcesConfig['sources']} only the enabled entries
 */
export function enabledSources(config) {
  return config.sources.filter((source) => source.enabled);
}

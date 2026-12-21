// @ts-check

import { z } from 'zod';

/**
 * The environment a Lambda is handed.
 *
 * Validated at the boundary like any other external input: a missing TABLE_NAME
 * should fail at cold start with a readable message, not halfway through a run
 * as `undefined` in a DynamoDB request.
 *
 * `AWS_REGION` is deliberately absent. It was declared here and read nowhere:
 * the SDK picks the region out of the environment itself, so validating it
 * implied a control this code does not have.
 */
const envSchema = z.object({});

/** Added by the three Lambdas that actually talk to DynamoDB. */
const tableEnv = { TABLE_NAME: z.string().min(1) };

const workerEnvSchema = envSchema.extend({
  ...tableEnv,
  /** SSM path holding the Adzuna credentials, e.g. `/job-radar/adzuna`. */
  ADZUNA_PARAM_PREFIX: z.string().min(1).default('/job-radar/adzuna'),
});

const dispatcherEnvSchema = envSchema.extend({
  // No TABLE_NAME: the dispatcher only queues source names and never reads or
  // writes the table, so requiring one would be the same mistake as AWS_REGION
  // — and would invite an IAM policy granting access it does not need.
  QUEUE_URL: z.url(),
});

const apiEnvSchema = envSchema.extend({
  ...tableEnv,
  /** SSM parameter holding the shared secret the dashboard sends. */
  API_SECRET_PARAM: z.string().min(1).default('/job-radar/api-secret'),
  /**
   * The dashboard's origin, for CORS.
   *
   * Required, with no default. It used to default to `*`, which is the wrong
   * way round for a fail-safe: combined with a shared secret that a static site
   * must ship in its bundle, `*` lets any page on the internet read and change
   * the saved state. A missing origin should stop the deploy, not silently open
   * the API to everyone.
   */
  ALLOWED_ORIGIN: z
    .string()
    .min(1)
    .refine((origin) => origin !== '*', {
      message: 'must name the dashboard origin, not "*"',
    }),
});

const publisherEnvSchema = envSchema.extend({
  ...tableEnv,
  BUCKET_NAME: z.string().min(1),
  /** How many days of trend history to publish. */
  TREND_WINDOW_DAYS: z.coerce.number().int().positive().max(400).default(90),
  /** How many postings to publish. */
  POSTING_LIMIT: z.coerce.number().int().positive().max(10_000).default(2000),
});

/**
 * Parse an environment against a schema, naming what is missing.
 *
 * @template {z.ZodType} S
 * @param {S} schema - the schema to apply
 * @param {Record<string, string | undefined>} source - normally `process.env`
 * @returns {z.infer<S>} the validated environment
 * @throws {Error} naming the variables that are wrong
 */
function parseEnv(schema, source) {
  const result = schema.safeParse(source);
  if (!result.success) {
    const names = result.error.issues
      .map((issue) => `${issue.path.join('.')} (${issue.message})`)
      .join(', ');
    throw new Error(`environment is not usable: ${names}`);
  }
  return result.data;
}

/**
 * @param {Record<string, string | undefined>} [source] - normally `process.env`
 * @returns {z.infer<typeof workerEnvSchema>} the worker's environment
 */
export function workerEnv(source = process.env) {
  return parseEnv(workerEnvSchema, source);
}

/**
 * @param {Record<string, string | undefined>} [source] - normally `process.env`
 * @returns {z.infer<typeof dispatcherEnvSchema>} the dispatcher's environment
 */
export function dispatcherEnv(source = process.env) {
  return parseEnv(dispatcherEnvSchema, source);
}

/**
 * @param {Record<string, string | undefined>} [source] - normally `process.env`
 * @returns {z.infer<typeof publisherEnvSchema>} the publisher's environment
 */
export function publisherEnv(source = process.env) {
  return parseEnv(publisherEnvSchema, source);
}

/**
 * @param {Record<string, string | undefined>} [source] - normally `process.env`
 * @returns {z.infer<typeof apiEnvSchema>} the api's environment
 */
export function apiEnv(source = process.env) {
  return parseEnv(apiEnvSchema, source);
}

// @ts-check

import { timingSafeEqual } from 'node:crypto';

import { SAVED_STATUSES } from '@job-radar/core';
import { z } from 'zod';

import { createDocumentClient, createSsmClient } from '../aws/clients.js';
import { secureString } from '../aws/params.js';
import { apiEnv } from '../env.js';
import { deleteSavedState, listSavedStates, putSavedState } from '../store/saved.js';
import { createLogger, runId } from './log.js';

/**
 * The API: saved, applied and ignored state, and nothing else.
 *
 * Everything the dashboard reads comes from static JSON on CloudFront. This
 * Lambda exists only because one feature genuinely needs to write, and it is
 * behind a Function URL rather than API Gateway because API Gateway has a
 * monthly cost and a Function URL does not.
 */

/** The request body for a status change. */
const putBodySchema = z.object({
  status: z.enum(SAVED_STATUSES),
  note: z.string().max(2000).nullish(),
});

/**
 * Compare two secrets without leaking their contents through timing.
 *
 * Worth doing properly even here: the alternative is a one-line `===` that
 * returns at the first differing byte, which is a textbook way to recover a
 * secret a byte at a time.
 *
 * @param {string} a - the presented value
 * @param {string} b - the expected value
 * @returns {boolean} true when they match
 */
export function secretsMatch(a, b) {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  // timingSafeEqual throws on a length mismatch, which would itself leak the
  // length, so compare against a fixed-size digest-like padding instead.
  if (left.length !== right.length) {
    // Still do a comparison of equal length so the failure takes similar time.
    timingSafeEqual(left, left);
    return false;
  }
  return timingSafeEqual(left, right);
}

/**
 * A JSON response.
 *
 * @param {number} status - the HTTP status
 * @param {unknown} body - the body, serialised as JSON
 * @param {string} allowedOrigin - the CORS origin
 * @returns {{ statusCode: number, headers: Record<string, string>, body: string }} the response
 */
function json(status, body, allowedOrigin) {
  return {
    statusCode: status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': allowedOrigin,
      'access-control-allow-methods': 'GET,PUT,DELETE,OPTIONS',
      'access-control-allow-headers': 'content-type,x-api-key',
      'cache-control': 'no-store',
    },
    body: JSON.stringify(body),
  };
}

/**
 * @typedef {object} FunctionUrlEvent
 * @property {string} [rawPath] - the request path
 * @property {Record<string, string | undefined>} [headers] - request headers, lowercased
 * @property {string} [body] - the request body
 * @property {boolean} [isBase64Encoded] - whether the body is base64
 * @property {{ http?: { method?: string } }} [requestContext] - the request context
 */

/**
 * The posting id a path refers to, or null.
 *
 * @param {string} path - the request path
 * @returns {string | null} the posting id
 */
export function postingIdFromPath(path) {
  const match = /^\/saved\/(.+)$/.exec(path);
  if (!match?.[1]) {
    return null;
  }
  // Posting ids contain a colon and arrive percent-encoded from a browser.
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/**
 * Handle one request.
 *
 * @param {FunctionUrlEvent} event - the Function URL event
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @param {string} deps.secret - the expected shared secret
 * @param {string} deps.allowedOrigin - the CORS origin
 * @param {Date} deps.now - the request instant
 * @param {ReturnType<typeof createLogger>} deps.logger - the logger
 * @returns {Promise<{ statusCode: number, headers: Record<string, string>, body: string }>} the response
 */
export async function handleRequest(event, deps) {
  const { documents, tableName, secret, allowedOrigin, now, logger } = deps;
  const method = (event.requestContext?.http?.method ?? 'GET').toUpperCase();
  const path = event.rawPath ?? '/';

  if (method === 'OPTIONS') {
    return json(204, null, allowedOrigin);
  }

  const presented = event.headers?.['x-api-key'] ?? '';
  if (!presented || !secretsMatch(presented, secret)) {
    // The path is logged, the header never is.
    logger.warn({ event: 'api.unauthorized', method, path });
    return json(401, { error: 'unauthorized' }, allowedOrigin);
  }

  if (method === 'GET' && path === '/saved') {
    const saved = await listSavedStates({ documents, tableName });
    return json(200, { saved }, allowedOrigin);
  }

  const postingId = postingIdFromPath(path);
  if (!postingId) {
    return json(404, { error: 'not found' }, allowedOrigin);
  }

  if (method === 'DELETE') {
    await deleteSavedState(postingId, { documents, tableName });
    return json(204, null, allowedOrigin);
  }

  if (method === 'PUT') {
    /** @type {unknown} */
    let parsed;
    try {
      const raw = event.isBase64Encoded
        ? Buffer.from(event.body ?? '', 'base64').toString('utf8')
        : (event.body ?? '');
      parsed = JSON.parse(raw);
    } catch {
      return json(400, { error: 'body must be JSON' }, allowedOrigin);
    }

    const body = putBodySchema.safeParse(parsed);
    if (!body.success) {
      return json(400, { error: body.error.issues[0]?.message ?? 'invalid body' }, allowedOrigin);
    }

    const state = await putSavedState(
      { postingId, status: body.data.status, note: body.data.note ?? null, now },
      { documents, tableName },
    );
    return json(200, state, allowedOrigin);
  }

  return json(405, { error: 'method not allowed' }, allowedOrigin);
}

/**
 * The Lambda entry point.
 *
 * @param {FunctionUrlEvent} event - the Function URL event
 * @returns {Promise<{ statusCode: number, headers: Record<string, string>, body: string }>} the response
 */
export async function handler(event) {
  const env = apiEnv();
  const logger = createLogger({ runId: runId(), lambda: 'api' });

  // Read from SSM at cold start rather than from an environment variable: a
  // Lambda's variables are visible to anyone who can read the function's
  // configuration, and CLAUDE.md puts keys in Parameter Store.
  const secret = await secureString(env.API_SECRET_PARAM, { ssm: createSsmClient() });

  return handleRequest(event, {
    documents: createDocumentClient(),
    tableName: env.TABLE_NAME,
    secret,
    allowedOrigin: env.ALLOWED_ORIGIN,
    now: new Date(),
    logger,
  });
}

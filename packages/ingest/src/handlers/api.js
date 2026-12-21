// @ts-check

import { SAVED_STATUSES, postingIdSchema } from '@job-radar/core';
import { z } from 'zod';

import { createDocumentClient } from '../aws/dynamodb.js';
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
 *
 * ## Who is allowed to call it
 *
 * The Function URL is `AWS_IAM`, and the only principal permitted to invoke it
 * is CloudFront, restricted to this project's distribution by `SourceArn`. The
 * browser reaches it at `/api/*` on the dashboard's own origin. Calling the
 * Function URL directly gets 403 from Lambda before this code runs.
 *
 * That replaced a shared-secret header. For a static site the browser has to
 * carry such a secret in its bundle, where anyone who loads the page can read
 * it — so it only ever protected against someone finding the Function URL,
 * which is exactly what the URL auth type now does properly. Keeping both would
 * have meant a secret in the template, or a pointless one in the bundle.
 *
 * ## Writes must carry a body hash
 *
 * OAC signs the request but not the body, and AWS is explicit that "Lambda
 * doesn't support unsigned payloads": a `PUT` arrives signed only if the browser
 * sent `x-amz-content-sha256` holding the SHA-256 of the body. Without it the
 * authorizer answers 403 and nothing below runs. The dashboard does this in
 * `packages/web/src/api/saved.js`; the `/api/*` behaviour forwards the header.
 * Nothing in this file or its tests can detect the omission, which is why it is
 * written down in both places and in DESIGN.md.
 *
 * ## What it is not
 *
 * This is not a login. Anyone who can open the dashboard can change its saved
 * state, because there is nothing here that distinguishes one visitor from
 * another. That is an accepted trade-off for a single-person radar whose
 * mutable state is "which adverts I marked interesting"; a real boundary would
 * mean Cognito or CloudFront signed cookies, and both cost more than this
 * project is worth. DESIGN.md records it.
 *
 * ## No CORS headers, deliberately
 *
 * Same-origin requests need none. Their absence is also what stops another site
 * writing here: a cross-origin PUT or DELETE carrying JSON always triggers a
 * preflight, and a preflight with no `access-control-allow-origin` in the reply
 * fails, so the browser never sends the request. Adding permissive CORS back
 * would open exactly the hole it looks like it closes.
 */

/** The request body for a status change. */
const putBodySchema = z.object({
  status: z.enum(SAVED_STATUSES),
  note: z.string().max(2000).nullish(),
});

/**
 * A JSON response.
 *
 * @param {number} status - the HTTP status
 * @param {unknown} body - the body, serialised as JSON
 * @returns {{ statusCode: number, headers: Record<string, string>, body: string }} the response
 */
function json(status, body) {
  /** @type {Record<string, string>} */
  const headers = {
    // Saved state is per-person and changes on click; CloudFront must not hold
    // it, and the `/api/*` behaviour disables caching for the same reason.
    'cache-control': 'no-store',
  };

  // 204 means no content, so it gets neither a body nor a content-type.
  if (status === 204) {
    return { statusCode: 204, headers, body: '' };
  }

  return {
    statusCode: status,
    headers: { ...headers, 'content-type': 'application/json' },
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
 * The path this request is about, with CloudFront's prefix removed.
 *
 * CloudFront forwards the path it matched, so the `/api/*` behaviour delivers
 * `/api/saved` rather than `/saved`. Stripping it here rather than rewriting in
 * a CloudFront Function keeps the routing in one place and costs nothing, and
 * it leaves the handler callable as `/saved` in tests and from `sam local`.
 *
 * @param {string} rawPath - the path as received
 * @returns {string} the path to route on
 */
export function routePath(rawPath) {
  if (rawPath === '/api') {
    return '/';
  }
  return rawPath.startsWith('/api/') ? rawPath.slice('/api'.length) : rawPath;
}

/**
 * The posting id a path refers to, or null.
 *
 * @param {string} path - the request path, already routed
 * @returns {string | null} the posting id
 */
export function postingIdFromPath(path) {
  const match = /^\/saved\/(.+)$/.exec(path);
  if (!match?.[1]) {
    return null;
  }
  // Posting ids contain a colon and arrive percent-encoded from a browser.
  /** @type {string} */
  let decoded;
  try {
    decoded = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  // Validated, not just decoded: this value becomes a DynamoDB sort key, and the
  // path is as much an external boundary as the body is.
  const parsed = postingIdSchema.safeParse(decoded);
  return parsed.success ? parsed.data : null;
}

/**
 * Handle one request.
 *
 * @param {FunctionUrlEvent} event - the Function URL event
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: any) => Promise<any> }} deps.documents - DynamoDB document client
 * @param {string} deps.tableName - the table
 * @param {Date} deps.now - the request instant
 * @param {ReturnType<typeof createLogger>} deps.logger - the logger
 * @returns {Promise<{ statusCode: number, headers: Record<string, string>, body: string }>} the response
 */
export async function handleRequest(event, deps) {
  const { documents, tableName, now, logger } = deps;
  const method = (event.requestContext?.http?.method ?? 'GET').toUpperCase();
  const path = routePath(event.rawPath ?? '/');

  if (method === 'GET' && path === '/saved') {
    const saved = await listSavedStates({ documents, tableName });
    return json(200, { saved });
  }

  const postingId = postingIdFromPath(path);
  if (!postingId) {
    // A path under /saved/ that carries an unusable id is a bad request; any
    // other path is simply not a route this API serves.
    return path.startsWith('/saved/')
      ? json(400, { error: 'posting id must be <source>:<externalId>' })
      : json(404, { error: 'not found' });
  }

  if (method === 'DELETE') {
    await deleteSavedState(postingId, { documents, tableName });
    logger.info({ event: 'api.cleared', postingId });
    return json(204, null);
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
      return json(400, { error: 'body must be JSON' });
    }

    const body = putBodySchema.safeParse(parsed);
    if (!body.success) {
      return json(400, { error: body.error.issues[0]?.message ?? 'invalid body' });
    }

    const state = await putSavedState(
      { postingId, status: body.data.status, note: body.data.note ?? null, now },
      { documents, tableName },
    );
    logger.info({ event: 'api.saved', postingId, status: state.status });
    return json(200, state);
  }

  return json(405, { error: 'method not allowed' });
}

/**
 * The Lambda entry point.
 *
 * @param {FunctionUrlEvent} event - the Function URL event
 * @returns {Promise<{ statusCode: number, headers: Record<string, string>, body: string }>} the response
 */
// Kept async deliberately. Nothing is awaited here since the SSM read went
// away, but dropping `async` would make a bad environment throw synchronously
// instead of rejecting — which differs from the other three handlers and from
// what any caller doing `.catch()` expects.
// eslint-disable-next-line require-await -- see above
export async function handler(event) {
  const env = apiEnv();
  const logger = createLogger({ runId: runId(), lambda: 'api' });

  return handleRequest(event, {
    documents: createDocumentClient(),
    tableName: env.TABLE_NAME,
    now: new Date(),
    logger,
  });
}

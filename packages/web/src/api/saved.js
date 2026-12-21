// @ts-check

import { savedStateSchema } from '@job-radar/core';

/**
 * The saved / applied / ignored API, as the browser calls it.
 *
 * Everything else the dashboard shows is static JSON on CloudFront. This is the
 * only thing it writes, and it goes to `/api/*` on the dashboard's own origin —
 * the same distribution, so there is no cross-origin request and no key in the
 * bundle.
 *
 * ## Why every write carries a body hash
 *
 * The API is a Lambda function URL with `AuthType: AWS_IAM`, reachable only
 * through CloudFront, which signs each request with Origin Access Control. OAC
 * does not sign the body. AWS is explicit about what that means, in
 * "Restrict access to an AWS Lambda function URL origin":
 *
 * > **Important** If you use PUT or POST methods with your Lambda function URL,
 * > your users must compute the SHA256 of the body and include the payload hash
 * > value of the request body in the `x-amz-content-sha256` header when sending
 * > the request to CloudFront. Lambda doesn't support unsigned payloads.
 *
 * So the browser computes it. Without the header a `PUT` is rejected at the
 * authorizer, before any of our code runs — and this was found by reading that
 * page rather than by deploying, because nothing local can reproduce it: the
 * handler tests call the function directly and `sam validate` has no opinion.
 *
 * The header reaches the origin because the `/api/*` behaviour uses the
 * AllViewerExceptHostHeader origin request policy, which forwards every viewer
 * header but `Host`. It is not a CORS-safelisted header, which does not matter:
 * these requests are same-origin, and it is not on the forbidden list either.
 *
 * AWS documents the requirement for PUT and POST and says nothing about DELETE.
 * Rather than guess, `DELETE` sends the hash of its own empty body, which is
 * correct whether or not it is required.
 */

/** Where the API lives, relative to the dashboard. */
const BASE = '/api';

/**
 * SHA-256 of the empty string, hex.
 *
 * Hard-coded because it is a constant of the algorithm, and because a `DELETE`
 * should not have to await a digest of nothing.
 */
export const EMPTY_BODY_HASH = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

/**
 * The hex SHA-256 of a request body.
 *
 * `crypto.subtle` needs a secure context. The dashboard is HTTPS-only at the
 * edge and `localhost` counts as secure, so both the deployed site and `vite
 * dev` qualify.
 *
 * @param {string} body - the exact bytes that will be sent
 * @param {{ subtle: SubtleCrypto }} [crypto] - injected for tests
 * @returns {Promise<string>} the hash, lowercase hex
 */
export async function payloadHash(body, crypto = globalThis.crypto) {
  if (body === '') {
    return EMPTY_BODY_HASH;
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * @typedef {object} ApiDeps
 * @property {typeof globalThis.fetch} [fetch] - injected for tests
 * @property {{ subtle: SubtleCrypto }} [crypto] - injected for tests
 */

/**
 * Read a response, failing loudly on anything that is not the JSON we asked for.
 *
 * The distribution used to rewrite the API's own 403 and 404 into `200` with the
 * dashboard's HTML, which made a rejected write look like a successful one. That
 * rewrite is gone, but the check stays: a wrong content type here means
 * something upstream is answering for the API, and silently parsing it is how
 * that goes unnoticed for a week.
 *
 * Not `async`: there is nothing here to await, and the only rule it has to obey
 * is that its callers all reach it through `await`, so a synchronous throw still
 * surfaces as a rejected promise.
 *
 * @param {Response} response - the response
 * @returns {Promise<unknown>} the parsed body
 * @throws {Error} naming the status when the request failed
 */
function readJson(response) {
  if (!response.ok) {
    throw new Error(`saved-state API returned ${response.status}`);
  }
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) {
    throw new Error(`saved-state API returned ${type || 'no content type'}, not JSON`);
  }
  return response.json();
}

/**
 * Every saved state, newest first.
 *
 * @param {ApiDeps} [deps] - injected dependencies
 * @returns {Promise<import('@job-radar/core').SavedState[]>} the saved states
 */
export async function listSaved({ fetch = globalThis.fetch } = {}) {
  const response = await fetch(`${BASE}/saved`, { headers: { accept: 'application/json' } });
  const body = await readJson(response);

  // Checked by hand rather than with a zod envelope schema, so that `web` need
  // not declare zod of its own; `savedStateSchema` comes from core, which does.
  const saved = /** @type {{ saved?: unknown }} */ (body)?.saved;
  if (!Array.isArray(saved)) {
    throw new Error('saved-state API returned an unrecognised body');
  }

  return saved.map((item) => {
    const parsed = savedStateSchema.safeParse(item);
    if (!parsed.success) {
      throw new Error('saved-state API returned an unrecognised saved state');
    }
    return parsed.data;
  });
}

/**
 * Mark a posting saved, applied or ignored.
 *
 * @param {object} change - what to record
 * @param {string} change.postingId - the posting, `<source>:<externalId>`
 * @param {import('@job-radar/core').SavedState['status']} change.status - the new status
 * @param {string | null} [change.note] - an optional note
 * @param {ApiDeps} [deps] - injected dependencies
 * @returns {Promise<import('@job-radar/core').SavedState>} the stored state
 */
export async function setSaved(
  { postingId, status, note = null },
  { fetch = globalThis.fetch, crypto = globalThis.crypto } = {},
) {
  const body = JSON.stringify({ status, note });
  const response = await fetch(`${BASE}/saved/${encodeURIComponent(postingId)}`, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      // Required by the function URL's authorizer; see the note at the top.
      'x-amz-content-sha256': await payloadHash(body, crypto),
    },
    body,
  });

  const parsed = savedStateSchema.safeParse(await readJson(response));
  if (!parsed.success) {
    throw new Error('saved-state API returned an unrecognised body');
  }
  return parsed.data;
}

/**
 * Forget a posting's saved state.
 *
 * @param {string} postingId - the posting, `<source>:<externalId>`
 * @param {ApiDeps} [deps] - injected dependencies
 * @returns {Promise<void>} nothing
 */
export async function clearSaved(postingId, { fetch = globalThis.fetch } = {}) {
  const response = await fetch(`${BASE}/saved/${encodeURIComponent(postingId)}`, {
    method: 'DELETE',
    // Sent for a body that is empty: AWS documents the requirement for PUT and
    // POST and is silent on DELETE, and this is correct either way.
    headers: { 'x-amz-content-sha256': EMPTY_BODY_HASH },
  });

  if (!response.ok) {
    throw new Error(`saved-state API returned ${response.status}`);
  }
}

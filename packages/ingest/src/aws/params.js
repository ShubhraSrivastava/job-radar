// @ts-check

import { GetParametersCommand } from '@aws-sdk/client-ssm';

/**
 * Read API credentials from SSM Parameter Store.
 *
 * Parameter Store rather than Secrets Manager: standard parameters are free,
 * Secrets Manager is $0.40 per secret per month, and this project's budget is
 * zero. The values are SecureString, so they are KMS-encrypted at rest with the
 * AWS-managed key, which is also free.
 *
 * Fetched once per container and cached, because a warm Lambda would otherwise
 * call SSM on every invocation and SSM throttles at 40 requests a second on the
 * standard tier.
 */

/** @type {Map<string, { appId: string, appKey: string }>} */
const cache = new Map();

/** @type {Map<string, string>} */
const stringCache = new Map();

/**
 * The Adzuna credentials.
 *
 * @param {string} prefix - the SSM path prefix, e.g. `/job-radar/adzuna`
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: GetParametersCommand) => Promise<any> }} deps.ssm - the SSM client
 * @returns {Promise<{ appId: string, appKey: string }>} the credentials
 * @throws {Error} when either parameter is absent
 */
export async function adzunaCredentials(prefix, { ssm }) {
  const cached = cache.get(prefix);
  if (cached) {
    return cached;
  }

  const idName = `${prefix}/app-id`;
  const keyName = `${prefix}/app-key`;
  const names = [idName, keyName];
  const response = await ssm.send(new GetParametersCommand({ Names: names, WithDecryption: true }));

  /** @type {Map<string, string>} */
  const found = new Map();
  for (const parameter of response.Parameters ?? []) {
    if (parameter.Name && parameter.Value) {
      found.set(parameter.Name, parameter.Value);
    }
  }

  const missing = names.filter((name) => !found.has(name));
  if (missing.length > 0) {
    // The names are safe to log; the values never are.
    throw new Error(`missing SSM parameters: ${missing.join(', ')}`);
  }

  const credentials = {
    appId: /** @type {string} */ (found.get(idName)),
    appKey: /** @type {string} */ (found.get(keyName)),
  };
  cache.set(prefix, credentials);
  return credentials;
}

/** Drop the caches. Tests call this; a Lambda never needs to. */
export function clearCredentialCache() {
  cache.clear();
  stringCache.clear();
}

/**
 * A single SecureString parameter.
 *
 * @param {string} name - the full parameter name
 * @param {object} deps - injected dependencies
 * @param {{ send: (command: GetParametersCommand) => Promise<any> }} deps.ssm - the SSM client
 * @returns {Promise<string>} the value
 * @throws {Error} when the parameter does not exist
 */
export async function secureString(name, { ssm }) {
  const cached = stringCache.get(name);
  if (cached !== undefined) {
    return cached;
  }

  const response = await ssm.send(
    new GetParametersCommand({ Names: [name], WithDecryption: true }),
  );
  const value = (response.Parameters ?? []).find(
    (/** @type {{ Name?: string, Value?: string }} */ parameter) => parameter.Name === name,
  )?.Value;

  if (!value) {
    throw new Error(`missing SSM parameter: ${name}`);
  }
  stringCache.set(name, value);
  return value;
}

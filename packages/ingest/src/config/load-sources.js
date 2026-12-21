// @ts-check

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { enabledSources, parseSourcesConfig } from './sources-schema.js';

/**
 * Where `config/sources.json` sits relative to this file.
 *
 * Resolved from `import.meta.url` rather than `process.cwd()`: a Lambda's
 * working directory is not the repository root, and the local runner is invoked
 * from wherever the developer happens to be standing.
 */
const CONFIG_URL = new URL('../../../../config/sources.json', import.meta.url);

/**
 * The config, parsed once per container.
 *
 * Keyed by path so a test that loads a fixture config does not poison the
 * default. The file ships inside the deployment package and cannot change while
 * a container lives, so re-reading and re-parsing it on every invocation was
 * pure waste — the handlers called this inside `handler()`.
 *
 * @type {Map<string, import('./sources-schema.js').SourcesConfig>}
 */
const configCache = new Map();

/**
 * Freeze an object and everything under it.
 *
 * The cached config is now shared by every caller in the container, so a stray
 * mutation would travel between invocations and be very hard to find. Modules
 * are strict mode, so writing to a frozen object throws rather than silently
 * doing nothing.
 *
 * @template T
 * @param {T} value - the value to freeze
 * @returns {T} the same value, deeply frozen
 */
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) {
      deepFreeze(inner);
    }
  }
  return value;
}

/** Drop the parsed config. Tests call this; a Lambda never needs to. */
export function clearSourcesConfigCache() {
  configCache.clear();
}

/**
 * Read and validate `config/sources.json`.
 *
 * @param {string} [path] - an explicit path, for tests
 * @returns {Promise<import('./sources-schema.js').SourcesConfig>} the validated config
 */
export async function loadSourcesConfig(path = fileURLToPath(CONFIG_URL)) {
  const cached = configCache.get(path);
  if (cached) {
    return cached;
  }

  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    throw new Error(`could not read ${path}: ${error instanceof Error ? error.message : error}`, {
      cause: error,
    });
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${path} is not valid JSON: ${error instanceof Error ? error.message : error}`,
      {
        cause: error,
      },
    );
  }

  const config = deepFreeze(parseSourcesConfig(data));
  configCache.set(path, config);
  return config;
}

/**
 * The work to do, one entry per enabled source, with defaults folded in.
 *
 * The adapters each need `defaults` alongside their own settings, and folding it
 * in here keeps that out of three constructors — and keeps the dispatcher's SQS
 * message to just a source slug.
 *
 * @param {import('./sources-schema.js').SourcesConfig} config - the validated config
 * @returns {Array<import('./sources-schema.js').SourcesConfig['sources'][number] & { defaults: import('./sources-schema.js').SourcesConfig['defaults'] }>} the enabled sources
 */
export function sourceTasks(config) {
  return enabledSources(config).map((source) => ({ ...source, defaults: config.defaults }));
}

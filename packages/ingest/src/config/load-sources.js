// @ts-check

import { readFile } from 'node:fs/promises';

import sourcesJson from '../../../../config/sources.json' with { type: 'json' };

import { enabledSources, parseSourcesConfig } from './sources-schema.js';

/**
 * The config is imported, not read from disk.
 *
 * It used to be resolved from `import.meta.url` and read with `readFile`, which
 * works locally and fails in a deployed Lambda: once the handler is bundled to
 * `/var/task/index.js`, `../../../../config/sources.json` resolves to
 * `/config/sources.json`, and every function dies at cold start. A static import
 * is inlined by the bundler, so the config travels with the code.
 *
 * `packages/core` already loads its skills dictionary the same way, so this is
 * the existing pattern rather than a new one.
 *
 * The trade-off is that changing a source now needs a deploy. That costs
 * nothing real: the file is in the repository, so changing it always meant a
 * commit, and CI deploys on a push to main. What DESIGN.md promises — that a
 * config change needs no message format to version, and that a message sitting
 * in the DLQ overnight cannot resurrect a stale board list — is untouched,
 * because the worker still reads the config rather than the message.
 *
 * An explicit path still reads from disk, which is what the tests use to prove
 * the checked-in file parses.
 */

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
  bundled = undefined;
}

/** The bundled config, validated and frozen on first use. */
let bundled;

/**
 * The config that shipped with this code.
 *
 * @returns {import('./sources-schema.js').SourcesConfig} the validated config
 */
export function bundledConfig() {
  bundled ??= deepFreeze(parseSourcesConfig(sourcesJson));
  return bundled;
}

/**
 * Read and validate the sources config.
 *
 * @param {string} [path] - an explicit path to read from disk; omitted, the
 *   bundled config is used
 * @returns {Promise<import('./sources-schema.js').SourcesConfig>} the validated config
 */
export async function loadSourcesConfig(path) {
  if (path === undefined) {
    return bundledConfig();
  }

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

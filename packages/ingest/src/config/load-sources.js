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
 * Read and validate `config/sources.json`.
 *
 * @param {string} [path] - an explicit path, for tests
 * @returns {Promise<import('./sources-schema.js').SourcesConfig>} the validated config
 */
export async function loadSourcesConfig(path = fileURLToPath(CONFIG_URL)) {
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

  return parseSourcesConfig(data);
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

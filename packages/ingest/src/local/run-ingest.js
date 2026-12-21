// @ts-check

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { loadSourcesConfig } from '../config/load-sources.js';
import { createLogger, runId } from '../handlers/log.js';
import { publish } from '../handlers/publisher.js';
import { processBatch } from '../handlers/worker.js';
import { createMemoryBucket, createMemoryTable } from './memory-store.js';

/**
 * The local runner: the whole pipeline on one machine, no AWS account.
 *
 * It wires the real worker and publisher to an in-memory table and bucket, then
 * writes the three documents to disk. Two uses: checking that a change to an
 * adapter still produces sensible JSON, and generating the sample data the
 * dashboard is built against in M5.
 *
 *   npm run local:ingest              # from recorded fixtures, no network
 *   npm run local:ingest -- --live    # against the real APIs
 *
 * Adzuna is skipped unless ADZUNA_APP_ID and ADZUNA_APP_KEY are in the
 * environment: it is the one source that needs credentials, and failing the
 * whole run for want of them would make the tool useless for the other two.
 */

/** Where the sample documents are written. */
const OUTPUT_DIR = new URL('../../../web/public/sample/', import.meta.url);

/** Which fixture stands in for which source when running offline. */
const OFFLINE_FIXTURES = /** @type {Record<string, string>} */ ({
  adzuna: 'adzuna-search.json',
  greenhouse: 'greenhouse-engineering.json',
  lever: 'lever-postings-india.json',
});

/**
 * Parse the command line.
 *
 * @param {string[]} argv - normally `process.argv.slice(2)`
 * @returns {{ live: boolean, sources: string[] | null, days: number }} the options
 */
export function parseArgs(argv) {
  const live = argv.includes('--live');
  const sourceArg = argv.find((arg) => arg.startsWith('--source='));
  const daysArg = argv.find((arg) => arg.startsWith('--days='));

  return {
    live,
    sources: sourceArg ? sourceArg.slice('--source='.length).split(',').filter(Boolean) : null,
    days: daysArg ? Number(daysArg.slice('--days='.length)) : 90,
  };
}

/**
 * A `fetchJson` that answers from recorded fixtures instead of the network.
 *
 * @param {Record<string, string>} fixtures - source slug to fixture file
 * @returns {Promise<(url: string) => Promise<unknown>>} the offline client
 */
async function offlineFetchJson(fixtures) {
  /** @type {Map<string, unknown>} */
  const bySource = new Map();
  for (const [source, file] of Object.entries(fixtures)) {
    const path = fileURLToPath(new URL(`../../tests/fixtures/${file}`, import.meta.url));
    // eslint-disable-next-line no-await-in-loop -- three small files, read once at startup
    bySource.set(source, JSON.parse(await readFile(path, 'utf8')));
  }

  // eslint-disable-next-line require-await -- it stands in for fetchJson, which returns a promise
  return async (url) => {
    const host = new URL(url).host;
    if (host.includes('adzuna')) {
      return bySource.get('adzuna');
    }
    if (host.includes('greenhouse')) {
      return bySource.get('greenhouse');
    }
    if (host.includes('lever')) {
      return bySource.get('lever');
    }
    throw new Error(`no fixture for ${host}`);
  };
}

/**
 * Trim the config so an offline run produces usable sample data.
 *
 * Offline, one fixture answers for every request, so seven Greenhouse boards
 * would replay the same four Twilio jobs seven times and the sample dashboard
 * would show one role advertised by seven different companies. One board and one
 * query per source keeps the sample honest about what a real run looks like.
 *
 * @param {import('../config/sources-schema.js').SourcesConfig} config - the validated config
 * @returns {import('../config/sources-schema.js').SourcesConfig} the trimmed config
 */
export function trimForOffline(config) {
  return {
    ...config,
    sources: config.sources.map((source) => {
      if (source.source === 'adzuna') {
        return { ...source, queries: source.queries.slice(0, 1), maxPages: 1 };
      }
      return {
        ...source,
        boards: source.boards.slice(0, 1),
        ...('maxPages' in source ? { maxPages: 1 } : {}),
      };
    }),
  };
}

/**
 * An SSM stand-in for local runs.
 *
 * Offline the credentials are never checked against anything, so placeholders
 * are enough and asking the developer for real ones would be theatre. Live, the
 * values come from the environment, because a laptop has no Parameter Store.
 *
 * @param {object} options - options
 * @param {boolean} options.live - whether the run hits the real APIs
 * @param {Record<string, string | undefined>} options.env - the process environment
 * @returns {{ send: (command: any) => Promise<any> }} the fake client
 */
export function localSsm({ live, env }) {
  return {
    // eslint-disable-next-line require-await -- it stands in for the SSM client, whose send returns a promise
    async send(command) {
      const names = /** @type {string[]} */ (command?.input?.Names ?? []);
      /** @type {Record<string, string | undefined>} */
      const values = {
        'app-id': live ? env.ADZUNA_APP_ID : 'offline-app-id',
        'app-key': live ? env.ADZUNA_APP_KEY : 'offline-app-key',
      };
      return {
        Parameters: names
          .map((name) => ({ Name: name, Value: values[name.split('/').pop() ?? ''] }))
          .filter((parameter) => parameter.Value),
      };
    },
  };
}

/**
 * Which sources to run, and why the others were left out.
 *
 * @param {import('../config/sources-schema.js').SourcesConfig} config - the validated config
 * @param {object} options - the run options
 * @param {string[] | null} options.sources - an explicit list, or null for all enabled
 * @param {boolean} options.live - whether the run hits the real APIs
 * @param {Record<string, string | undefined>} options.env - the process environment
 * @returns {{ run: string[], skipped: { source: string, reason: string }[] }} the plan
 */
export function planSources(config, { sources, live, env }) {
  /** @type {string[]} */
  const run = [];
  /** @type {{ source: string, reason: string }[]} */
  const skipped = [];

  for (const entry of config.sources) {
    const name = entry.source;
    if (sources && !sources.includes(name)) {
      continue;
    }
    if (!sources && !entry.enabled) {
      skipped.push({ source: name, reason: 'disabled in config/sources.json' });
      continue;
    }
    if (name === 'adzuna' && live && !(env.ADZUNA_APP_ID && env.ADZUNA_APP_KEY)) {
      skipped.push({ source: name, reason: 'set ADZUNA_APP_ID and ADZUNA_APP_KEY to include it' });
      continue;
    }
    if (name === 'greenhouse' && entry.boards.length === 0) {
      skipped.push({ source: name, reason: 'no boards configured' });
      continue;
    }
    if (name === 'lever' && entry.boards.length === 0) {
      skipped.push({ source: name, reason: 'no boards configured' });
      continue;
    }
    run.push(name);
  }

  return { run, skipped };
}

/**
 * Run the pipeline and write the documents.
 *
 * @param {object} options - the run options
 * @param {boolean} options.live - hit the real APIs
 * @param {string[] | null} options.sources - an explicit source list
 * @param {number} options.days - trend window
 * @param {Record<string, string | undefined>} [options.env] - the process environment
 * @param {URL} [options.outputDir] - where to write
 * @returns {Promise<{ written: string[], results: unknown[], skipped: { source: string, reason: string }[] }>} what happened
 */
export async function runIngest({
  live,
  sources,
  days,
  env = process.env,
  outputDir = OUTPUT_DIR,
}) {
  const logger = createLogger({ runId: runId(), lambda: 'local' });
  const loaded = await loadSourcesConfig();
  const config = live ? loaded : trimForOffline(loaded);
  const { run, skipped } = planSources(config, { sources, live, env });

  for (const entry of skipped) {
    logger.warn({ event: 'local.source_skipped', ...entry });
  }
  if (run.length === 0) {
    throw new Error('no sources to run; pass --source=greenhouse to force one');
  }

  const table = createMemoryTable();
  const bucket = createMemoryBucket();
  const now = new Date();

  const { batchItemFailures, results } = await processBatch(
    { Records: run.map((source) => ({ messageId: source, body: JSON.stringify({ source }) })) },
    {
      config,
      documents: table,
      ssm: localSsm({ live, env }),
      tableName: 'JobRadar-local',
      paramPrefix: '/job-radar/adzuna',
      now,
      logger,
      ...(live ? {} : { fetchJson: /** @type {any} */ (await offlineFetchJson(OFFLINE_FIXTURES)) }),
    },
  );

  for (const failure of batchItemFailures) {
    logger.error({ event: 'local.source_failed', source: failure.itemIdentifier });
  }

  await publish({
    documents: table,
    s3: bucket,
    tableName: 'JobRadar-local',
    bucket: 'job-radar-local',
    config,
    windowDays: days,
    postingLimit: 2000,
    now,
    logger,
  });

  await mkdir(outputDir, { recursive: true });
  /** @type {string[]} */
  const written = [];
  for (const [key, body] of bucket.objects) {
    const name = key.replace(/^data\//, '');
    const path = fileURLToPath(new URL(name, outputDir));
    // eslint-disable-next-line no-await-in-loop -- three small files
    await writeFile(path, `${JSON.stringify(JSON.parse(body), null, 2)}\n`);
    written.push(path);
  }

  logger.info({ event: 'local.done', sources: run, written: written.length });
  return { written, results, skipped };
}

/* c8 ignore start -- the CLI entry point; the work it calls is covered above */
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const options = parseArgs(process.argv.slice(2));
  runIngest(options)
    .then(({ written, results, skipped }) => {
      console.log('\nRan:', results.map((r) => JSON.stringify(r)).join('\n     '));
      if (skipped.length > 0) {
        console.log('Skipped:', skipped.map((s) => `${s.source} (${s.reason})`).join(', '));
      }
      console.log('Wrote:\n  ' + written.join('\n  '));
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
/* c8 ignore stop */

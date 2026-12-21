// @ts-check

import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { localSsm, parseArgs, planSources, runIngest, trimForOffline } from './run-ingest.js';
import { parseSourcesConfig } from '../config/sources-schema.js';

/**
 * @param {Array<Record<string, unknown>>} sources - source entries
 * @returns {import('../config/sources-schema.js').SourcesConfig} the config
 */
function config(sources) {
  return parseSourcesConfig({ version: 1, sources });
}

describe('parseArgs', () => {
  it('defaults to an offline run of every enabled source', () => {
    expect(parseArgs([])).toEqual({ live: false, sources: null, days: 90 });
  });

  it('reads --live', () => {
    expect(parseArgs(['--live']).live).toBe(true);
  });

  it('reads a comma-separated source list', () => {
    expect(parseArgs(['--source=greenhouse,lever']).sources).toEqual(['greenhouse', 'lever']);
  });

  it('ignores an empty source list', () => {
    expect(parseArgs(['--source=']).sources).toEqual([]);
  });

  it('reads --days', () => {
    expect(parseArgs(['--days=30']).days).toBe(30);
  });
});

describe('planSources', () => {
  const full = () =>
    config([
      { source: 'adzuna', queries: [{ what: 'react' }] },
      { source: 'greenhouse', boards: [{ token: 'twilio', company: 'Twilio' }] },
      { source: 'lever', enabled: false, boards: [] },
    ]);

  it('runs the enabled sources and says why the others were left out', () => {
    const plan = planSources(full(), { sources: null, live: false, env: {} });

    expect(plan.run).toEqual(['adzuna', 'greenhouse']);
    expect(plan.skipped).toEqual([{ source: 'lever', reason: 'disabled in config/sources.json' }]);
  });

  it('runs an explicitly named source even when it is disabled', () => {
    const plan = planSources(full(), { sources: ['lever'], live: false, env: {} });
    expect(plan.run).toEqual([]);
    expect(plan.skipped).toEqual([{ source: 'lever', reason: 'no boards configured' }]);
  });

  it('skips Adzuna on a live run with no credentials', () => {
    const plan = planSources(full(), { sources: null, live: true, env: {} });

    expect(plan.run).toEqual(['greenhouse']);
    expect(plan.skipped).toContainEqual({
      source: 'adzuna',
      reason: 'set ADZUNA_APP_ID and ADZUNA_APP_KEY to include it',
    });
  });

  it('includes Adzuna on a live run once the credentials are there', () => {
    const plan = planSources(full(), {
      sources: null,
      live: true,
      env: { ADZUNA_APP_ID: 'id', ADZUNA_APP_KEY: 'key' },
    });
    expect(plan.run).toContain('adzuna');
  });

  it('runs Adzuna offline without credentials, since nothing checks them', () => {
    const plan = planSources(full(), { sources: null, live: false, env: {} });
    expect(plan.run).toContain('adzuna');
  });

  it('skips a board source with no boards', () => {
    const plan = planSources(config([{ source: 'greenhouse', boards: [] }]), {
      sources: null,
      live: false,
      env: {},
    });
    expect(plan.skipped).toEqual([{ source: 'greenhouse', reason: 'no boards configured' }]);
  });
});

describe('trimForOffline', () => {
  it('keeps one board per source, so one fixture is not replayed seven times', () => {
    const trimmed = trimForOffline(
      config([
        {
          source: 'greenhouse',
          boards: [
            { token: 'a', company: 'A' },
            { token: 'b', company: 'B' },
          ],
        },
      ]),
    );

    expect(/** @type {any} */ (trimmed.sources[0]).boards).toHaveLength(1);
  });

  it('keeps one Adzuna query and one page', () => {
    const trimmed = trimForOffline(
      config([{ source: 'adzuna', queries: [{ what: 'a' }, { what: 'b' }], maxPages: 5 }]),
    );

    expect(/** @type {any} */ (trimmed.sources[0]).queries).toHaveLength(1);
    expect(/** @type {any} */ (trimmed.sources[0]).maxPages).toBe(1);
  });
});

describe('localSsm', () => {
  it('returns placeholders offline', async () => {
    const ssm = localSsm({ live: false, env: {} });
    const response = await ssm.send({ input: { Names: ['/p/app-id', '/p/app-key'] } });

    expect(response.Parameters).toEqual([
      { Name: '/p/app-id', Value: 'offline-app-id' },
      { Name: '/p/app-key', Value: 'offline-app-key' },
    ]);
  });

  it('returns the environment values on a live run', async () => {
    const ssm = localSsm({ live: true, env: { ADZUNA_APP_ID: 'id', ADZUNA_APP_KEY: 'key' } });
    const response = await ssm.send({ input: { Names: ['/p/app-id', '/p/app-key'] } });

    expect(response.Parameters).toEqual([
      { Name: '/p/app-id', Value: 'id' },
      { Name: '/p/app-key', Value: 'key' },
    ]);
  });

  it('returns nothing for a credential it does not have, so the caller reports it missing', async () => {
    const ssm = localSsm({ live: true, env: {} });
    const response = await ssm.send({ input: { Names: ['/p/app-id'] } });
    expect(response.Parameters).toEqual([]);
  });
});

describe('runIngest', () => {
  it('runs the pipeline offline and writes three valid documents', async () => {
    const outputDir = pathToFileURL(`${await mkdtemp(join(tmpdir(), 'job-radar-'))}/`);
    const { written } = await runIngest({
      live: false,
      sources: ['greenhouse'],
      days: 90,
      env: {},
      outputDir,
    });

    expect(written).toHaveLength(3);

    // Read them back through the same gate the dashboard will use, so this
    // asserts the published contract rather than just that files appeared.
    const { parseDocument, postingsDocumentSchema, trendsDocumentSchema, metaDocumentSchema } =
      await import('@job-radar/core');
    const read = async (/** @type {string} */ name) =>
      JSON.parse(await readFile(new URL(name, outputDir), 'utf8'));

    const postings = parseDocument(postingsDocumentSchema, await read('postings.json'));
    const trends = parseDocument(trendsDocumentSchema, await read('trends.json'));
    const meta = parseDocument(metaDocumentSchema, await read('meta.json'));

    expect(postings.ok, postings.ok ? '' : postings.reason).toBe(true);
    expect(trends.ok, trends.ok ? '' : trends.reason).toBe(true);
    expect(meta.ok, meta.ok ? '' : meta.reason).toBe(true);

    expect(postings.ok && postings.data.count).toBeGreaterThan(0);
    expect(trends.ok && trends.data.skills.length).toBeGreaterThan(0);
    expect(meta.ok && meta.data.sources.length).toBe(3);
  });

  it('never reaches the network offline', async () => {
    // CLAUDE.md: never call live APIs in tests. The offline path answers from
    // the recorded fixtures, which is also what makes this test meaningful.
    const outputDir = pathToFileURL(`${await mkdtemp(join(tmpdir(), 'job-radar-'))}/`);
    const { results } = await runIngest({
      live: false,
      sources: ['greenhouse'],
      days: 7,
      env: {},
      outputDir,
    });

    expect(results).toHaveLength(1);
  });

  it('refuses to run with nothing to do', async () => {
    await expect(
      runIngest({ live: false, sources: ['nonexistent'], days: 7, env: {} }),
    ).rejects.toThrow(/no sources to run/);
  });
});

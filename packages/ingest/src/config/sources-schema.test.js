// @ts-check

import { describe, expect, it } from 'vitest';

import { enabledSources, parseSourcesConfig } from './sources-schema.js';

/**
 * A minimal valid config.
 *
 * @param {Record<string, unknown>} [overrides] - fields to replace
 * @returns {Record<string, unknown>} the config
 */
function config(overrides = {}) {
  return {
    version: 1,
    sources: [{ source: 'greenhouse', boards: [{ token: 'databricks', company: 'Databricks' }] }],
    ...overrides,
  };
}

describe('parseSourcesConfig', () => {
  it('fills in the documented defaults when the block is absent', () => {
    expect(parseSourcesConfig(config()).defaults).toEqual({
      timeoutMs: 15_000,
      maxRetries: 3,
      minIntervalMs: 1100,
      maxDaysOld: 7,
    });
  });

  it('fills in only the missing defaults when the block is partial', () => {
    const parsed = parseSourcesConfig(config({ defaults: { timeoutMs: 5000 } }));
    expect(parsed.defaults.timeoutMs).toBe(5000);
    expect(parsed.defaults.maxRetries).toBe(3);
  });

  it('defaults a board source to India-only and enabled', () => {
    const [source] = parseSourcesConfig(config()).sources;
    expect(source).toMatchObject({ enabled: true, locationFilter: 'india' });
  });

  it('rejects a mistyped key instead of silently ignoring it', () => {
    expect(() =>
      parseSourcesConfig(config({ sources: [{ source: 'greenhouse', boardz: [], boards: [] }] })),
    ).toThrow(/invalid/);
  });

  it('rejects an unknown source slug', () => {
    expect(() => parseSourcesConfig(config({ sources: [{ source: 'linkedin' }] }))).toThrow(
      /invalid/,
    );
  });

  it('rejects an empty sources list', () => {
    expect(() => parseSourcesConfig(config({ sources: [] }))).toThrow(/invalid/);
  });

  it('rejects the same source listed twice', () => {
    expect(() =>
      parseSourcesConfig(
        config({
          sources: [
            { source: 'greenhouse', boards: [] },
            { source: 'greenhouse', boards: [] },
          ],
        }),
      ),
    ).toThrow(/more than once/);
  });

  it('names the offending path in the error', () => {
    expect(() =>
      parseSourcesConfig(
        config({
          sources: [{ source: 'greenhouse', boards: [{ token: 'Acme Corp', company: 'Acme' }] }],
        }),
      ),
    ).toThrow(/sources\.0\.boards\.0\.token/);
  });

  it('rejects a board token that is not a slug', () => {
    for (const token of ['Databricks', 'data bricks', '-acme', '']) {
      expect(
        () =>
          parseSourcesConfig(
            config({ sources: [{ source: 'greenhouse', boards: [{ token, company: 'X' }] }] }),
          ),
        token,
      ).toThrow(/token/);
    }
  });

  it('rejects an Adzuna country Adzuna does not serve', () => {
    expect(() =>
      parseSourcesConfig(
        config({
          sources: [{ source: 'adzuna', country: 'jp', queries: [{ what: 'react' }] }],
        }),
      ),
    ).toThrow(/invalid/);
  });

  it('accepts India, which is the point of the project', () => {
    const parsed = parseSourcesConfig(
      config({
        sources: [{ source: 'adzuna', country: 'in', queries: [{ what: 'react', where: 'Pune' }] }],
      }),
    );
    expect(parsed.sources[0]).toMatchObject({ country: 'in', resultsPerPage: 50, maxPages: 5 });
  });

  it('requires at least one Adzuna query, since a blank search is not a search', () => {
    expect(() =>
      parseSourcesConfig(config({ sources: [{ source: 'adzuna', queries: [] }] })),
    ).toThrow(/invalid/);
  });

  it('caps resultsPerPage at the page size Adzuna is asked for', () => {
    expect(() =>
      parseSourcesConfig(
        config({
          sources: [{ source: 'adzuna', resultsPerPage: 500, queries: [{ what: 'react' }] }],
        }),
      ),
    ).toThrow(/invalid/);
  });

  it('defaults Lever to the global instance', () => {
    const parsed = parseSourcesConfig(config({ sources: [{ source: 'lever', boards: [] }] }));
    expect(parsed.sources[0]).toMatchObject({ region: 'global', limit: 100, maxPages: 5 });
  });

  it('rejects a non-object', () => {
    expect(() => parseSourcesConfig(null)).toThrow(/invalid/);
    expect(() => parseSourcesConfig('{}')).toThrow(/invalid/);
  });
});

describe('enabledSources', () => {
  it('drops the sources that are switched off', () => {
    const parsed = parseSourcesConfig(
      config({
        sources: [
          { source: 'greenhouse', boards: [] },
          { source: 'lever', enabled: false, boards: [] },
        ],
      }),
    );
    expect(enabledSources(parsed).map((source) => source.source)).toEqual(['greenhouse']);
  });
});

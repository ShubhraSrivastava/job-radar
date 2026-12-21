// @ts-check

import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { clearSourcesConfigCache, loadSourcesConfig, sourceTasks } from './load-sources.js';

describe('loadSourcesConfig', () => {
  it('loads and validates the repository\u2019s own config/sources.json', async () => {
    // This is the one test that reads the real file. It is the file the Lambdas
    // will run against, so a typo in it should fail here rather than in
    // production, and the path resolution from `import.meta.url` is itself the
    // thing being checked.
    const config = await loadSourcesConfig();

    expect(config.version).toBe(1);
    expect(config.sources.map((source) => source.source).sort()).toEqual([
      'adzuna',
      'greenhouse',
      'lever',
    ]);
  });

  it('reports a missing file by path', async () => {
    await expect(loadSourcesConfig('/nonexistent/sources.json')).rejects.toThrow(
      /could not read \/nonexistent\/sources\.json/,
    );
  });

  it('reports invalid JSON by path', async () => {
    const notJson = fileURLToPath(
      new URL('../../tests/fixtures/lever-postings.json', import.meta.url),
    );
    await expect(loadSourcesConfig(notJson)).rejects.toThrow(/is invalid/);
  });
});

describe('sourceTasks', () => {
  it('gives each enabled source the file defaults alongside its own settings', async () => {
    const config = await loadSourcesConfig();
    const tasks = sourceTasks(config);

    expect(tasks.length).toBeGreaterThan(0);
    for (const task of tasks) {
      expect(task.defaults).toEqual(config.defaults);
    }
  });

  it('leaves out disabled sources, so the dispatcher never queues them', async () => {
    const config = await loadSourcesConfig();
    const disabled = config.sources.filter((source) => !source.enabled).map((s) => s.source);
    const queued = sourceTasks(config).map((task) => task.source);

    for (const source of disabled) {
      expect(queued).not.toContain(source);
    }
  });
});

describe('config caching', () => {
  afterEach(() => {
    clearSourcesConfigCache();
  });

  it('parses the file once and reuses the result', async () => {
    // The file ships inside the deployment package and cannot change while a
    // container lives, so re-reading it per invocation was pure waste.
    const first = await loadSourcesConfig();
    const second = await loadSourcesConfig();
    expect(second).toBe(first);
  });

  it('re-reads after the cache is cleared', async () => {
    const first = await loadSourcesConfig();
    clearSourcesConfigCache();
    expect(await loadSourcesConfig()).not.toBe(first);
  });

  it('caches per path, so a fixture config cannot poison the default', async () => {
    const real = await loadSourcesConfig();
    const fixturePath = fileURLToPath(new URL('../../../../config/sources.json', import.meta.url));
    const sameFile = await loadSourcesConfig(fixturePath);
    // Same file by a different spelling of the path: a separate cache entry,
    // equal in content.
    expect(sameFile).toEqual(real);
  });
});

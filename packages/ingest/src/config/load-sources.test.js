// @ts-check

import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { loadSourcesConfig, sourceTasks } from './load-sources.js';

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

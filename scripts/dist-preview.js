// @ts-check

import { spawn } from 'node:child_process';
import { access, cp, mkdir, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Serving the built dashboard locally, the way CloudFront will.
 *
 * Shared by the Playwright smoke test and the screenshot script so they look at
 * exactly the same thing: the production bundle, reading the production
 * document prefix.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = resolve(ROOT, 'packages', 'web');

/** Where `vite preview` is pinned, so both callers agree on the URL. */
export const PREVIEW_PORT = 4173;
export const PREVIEW_URL = `http://127.0.0.1:${PREVIEW_PORT}`;

/**
 * Put the published documents where the built app expects them.
 *
 * The built app reads `/data/*.json`, because that is the prefix the publisher
 * Lambda writes to in S3. Nothing writes there locally, so this copies whatever
 * `npm run local:ingest` last produced in `public/sample/` into `dist/data/`.
 * That copy is what makes both the smoke test and the screenshots exercise the
 * real production path rather than the dev-only `/sample/` one.
 *
 * It neither builds nor ingests. Both are explicit steps in the npm scripts, so
 * a failure here names the step that was skipped instead of silently redoing it
 * and hiding a broken script.
 *
 * @returns {Promise<void>} nothing
 */
export async function prepareDist() {
  const dist = resolve(WEB, 'dist');
  const sample = resolve(WEB, 'public', 'sample');

  await assertDirectory(dist, 'npm run build');
  await assertDirectory(sample, 'npm run local:ingest');

  const documents = (await readdir(sample)).filter((name) => name.endsWith('.json'));
  if (documents.length === 0) {
    throw new Error(`No documents in ${sample}. Run: npm run local:ingest`);
  }

  const target = resolve(dist, 'data');
  await mkdir(target, { recursive: true });
  await Promise.all(documents.map((name) => cp(resolve(sample, name), resolve(target, name))));
}

/**
 * Start `vite preview`, or reuse one that is already listening.
 *
 * Playwright starts its own through `webServer`; this is for the screenshot
 * script, which is a plain Node program.
 *
 * @returns {Promise<() => void>} a function that stops the server it started
 */
export async function startPreview() {
  if (await isListening()) {
    return () => {};
  }

  // npm.cmd on Windows: `spawn` without a shell looks for a file called
  // exactly "npm", which does not exist there, and fails with ENOENT. Naming
  // the real file is safer than passing shell: true, which would bring shell
  // quoting rules along with it.
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

  const child = spawn(
    npm,
    // --host 127.0.0.1: see the note in packages/web/playwright.config.js.
    ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PREVIEW_PORT), '--strictPort'],
    { cwd: WEB, stdio: 'ignore' },
  );

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop -- polling is the point
    if (await isListening()) {
      return () => child.kill();
    }
    // eslint-disable-next-line no-await-in-loop -- polling is the point
    await new Promise((done) => setTimeout(done, 200));
  }

  child.kill();
  throw new Error(`${PREVIEW_URL} did not come up within 30s`);
}

/**
 * Whether something is already serving the preview URL.
 *
 * @returns {Promise<boolean>} true if it answers
 */
async function isListening() {
  try {
    const response = await fetch(PREVIEW_URL, { signal: AbortSignal.timeout(1000) });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Fail with the command that would have created the directory.
 *
 * @param {string} path - the directory that must exist
 * @param {string} command - what to run if it does not
 * @returns {Promise<void>} nothing
 */
async function assertDirectory(path, command) {
  try {
    await access(path);
  } catch {
    throw new Error(`Missing ${path}. Run: ${command}`);
  }
}

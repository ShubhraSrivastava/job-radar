// @ts-check

/* eslint-disable no-await-in-loop --
   Two browser contexts, one after the other. Running them in parallel would race for
   the same output files and halve nothing worth halving: the whole script takes a few
   seconds. */

import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

import { PREVIEW_URL, prepareDist, startPreview } from './dist-preview.js';

/**
 * Regenerate the README's screenshots.
 *
 *   npm run local:ingest && npm run build && npm run screenshots
 *
 * It drives the same production bundle the smoke test uses, so the pictures in
 * the README are of the thing that ships rather than a mock-up. It starts
 * `vite preview` itself, and reuses one that is already running. Committed as
 * PNGs because a repository nobody can see a picture of gets scrolled past.
 *
 * `PLAYWRIGHT_CHROMIUM_PATH` overrides the browser binary, as in
 * `packages/web/playwright.config.js`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'docs', 'screenshots');
const BASE = process.env.SCREENSHOT_URL ?? PREVIEW_URL;

/** Retina, because these are looked at by people, not measured. */
const SCALE = 2;

/**
 * Skills to pretend the reader already has.
 *
 * Seeded straight into `localStorage` rather than clicked, so the pictures do
 * not depend on the skills picker's markup and both schemes show the same
 * thing. An empty gaps panel is the one part of the dashboard that explains
 * nothing about what the dashboard is for.
 */
const STORAGE_KEY = 'job-radar.my-skills.v1';
const MY_SKILLS = ['React', 'Node.js', 'TypeScript', 'AWS', 'PostgreSQL'];

/**
 * Take the screenshots.
 *
 * @returns {Promise<void>} nothing
 */
async function main() {
  await mkdir(OUT, { recursive: true });
  await prepareDist();
  const stopPreview = await startPreview();

  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
  const browser = await chromium.launch(executablePath ? { executablePath } : {});

  try {
    for (const scheme of /** @type {const} */ (['light', 'dark'])) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
        deviceScaleFactor: SCALE,
        colorScheme: scheme,
      });
      await context.addInitScript(([key, skills]) => {
        globalThis.localStorage.setItem(key, JSON.stringify(skills));
      }, /** @type {[string, string[]]} */ ([STORAGE_KEY, MY_SKILLS]));

      const page = await context.newPage();
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await page.getByRole('table').waitFor();
      await page.screenshot({ path: resolve(OUT, `dashboard-${scheme}.png`) });

      if (scheme === 'light') {
        const gaps = page.getByRole('region', { name: /Your gaps/ });
        await gaps.waitFor();
        await gaps.screenshot({ path: resolve(OUT, 'gaps.png') });
      }

      await context.close();
    }
  } finally {
    await browser.close();
    stopPreview();
  }

  console.log(`Wrote screenshots to ${OUT}`);
}

await main();

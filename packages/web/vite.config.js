// @ts-check

import { rm } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Vite configuration for the dashboard.
 *
 * The dev server proxies nothing. `/sample/*` is served straight out of
 * `public/sample/`, written by `npm run local:ingest`, and `/api/*` has no local
 * equivalent — there is no DynamoDB here. The saved-state controls are expected
 * to fail under `npm run dev` and say so on screen rather than pretending to
 * work.
 *
 * In production the same app reads `/data/*` from CloudFront instead; see
 * `src/lib/documents.js` for the switch.
 */

/**
 * Keep the generated sample data out of the production bundle.
 *
 * `public/sample/` holds whatever `local:ingest` last wrote, and Vite copies
 * everything under `public/` into `dist/` verbatim. Without this the deployed
 * site would carry a stale second copy of the postings — harmless to render,
 * since nothing reads that path in production, but it is still a file nobody
 * asked for sitting in a public bucket. Deleting it after the bundle is written
 * is simpler than teaching Vite to skip one subdirectory.
 *
 * @returns {import('vite').Plugin} the plugin
 */
function dropSampleData() {
  /** @type {string} */
  let outDir;

  return {
    name: 'job-radar:drop-sample-data',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    async closeBundle() {
      const root = fileURLToPath(new URL('.', import.meta.url));
      const dist = isAbsolute(outDir) ? outDir : resolve(root, outDir);
      await rm(resolve(dist, 'sample'), { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), dropSampleData()],
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  server: {
    port: 5173,
  },
  preview: {
    port: 4173,
  },
});

// @ts-check

import { defineConfig, devices } from '@playwright/test';

/**
 * The smoke test: does the thing we actually ship still render?
 *
 * Every other test in this repo runs against jsdom or a mocked AWS client, and
 * none of them would notice a Tailwind build that emits no CSS, a visx chart
 * that throws in a real layout, or a bundle that fails to parse. This one opens
 * the production bundle in a real Chromium and looks at the page.
 *
 * It runs against `vite preview` serving `dist/`, not the dev server, so it
 * exercises the same files CloudFront will serve, including the production
 * document path (`/data/`). `global-setup.js` builds that directory and copies
 * the sample documents into it.
 *
 * It is deliberately not part of `npm test`: it needs a browser binary and a
 * build, which would make the fast feedback loop slow for everyone. CI runs it
 * as a separate job.
 *
 * `PLAYWRIGHT_CHROMIUM_PATH` overrides the browser binary, for sandboxes that
 * ship Chromium somewhere other than Playwright's own cache. Unset — which is
 * the normal case on a laptop and in CI — Playwright uses the browser that
 * `npx playwright install chromium` put in its cache.
 */

const chromiumPath = process.env.PLAYWRIGHT_CHROMIUM_PATH;

export default defineConfig({
  testDir: './tests',
  // Vitest owns `*.test.js`; this pattern keeps the two runners from finding
  // each other's files.
  testMatch: '**/*.spec.js',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
  globalSetup: './tests/global-setup.js',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: chromiumPath ? { executablePath: chromiumPath } : {},
      },
    },
  ],
  webServer: {
    // --host 127.0.0.1 explicitly: vite preview otherwise binds whatever
    // `localhost` resolves to, which on a GitHub runner is ::1 while Playwright
    // polls 127.0.0.1 — the server comes up and the wait still times out.
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});

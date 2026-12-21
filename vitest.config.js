// @ts-check

import { defineConfig } from 'vitest/config';

/**
 * Root test configuration.
 *
 * One project per workspace so a package's tests can get their own environment
 * without affecting the others: `web` switches to jsdom in M5, while `core` and
 * `ingest` stay on Node. Tests never reach the network — adapters are exercised
 * against recorded fixtures (see CLAUDE.md).
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'core',
          root: './packages/core',
          environment: 'node',
          include: ['src/**/*.test.js'],
        },
      },
      {
        test: {
          name: 'ingest',
          root: './packages/ingest',
          environment: 'node',
          include: ['src/**/*.test.js', 'tests/**/*.test.js'],
        },
      },
      {
        test: {
          name: 'web',
          root: './packages/web',
          environment: 'node',
          include: ['src/**/*.test.{js,jsx}'],
        },
      },
      {
        // Not an npm workspace, but the template holds one piece of real logic —
        // the CloudFront Function that routes the dashboard — and it had no test
        // until a `CustomErrorResponses` rule silently rewrote the API's errors.
        test: {
          name: 'infra',
          root: './infra',
          environment: 'node',
          include: ['tests/**/*.test.js'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: './coverage',
      include: ['packages/*/src/**/*.{js,jsx}'],
      exclude: ['**/*.test.{js,jsx}', '**/fixtures/**'],
    },
  },
});

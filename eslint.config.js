// @ts-check

import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

/**
 * Flat config (ESLint 10). Formatting is deliberately absent here: the
 * `eslint-config-prettier` block at the end switches off every stylistic rule
 * so Prettier owns formatting and the two tools cannot disagree.
 *
 * @type {import('eslint').Linter.Config[]}
 */
export default [
  {
    // `**/` on each: a bare `dist/` in flat config matches only the repository
    // root, so `infra/.aws-sam/` — where `sam build` puts 3 MB of bundled
    // output — was being linted. That surfaced as 2589 errors in other people's
    // minified code the first time a build ran.
    ignores: [
      '**/node_modules/',
      '**/dist/',
      '**/build/',
      '**/coverage/',
      '**/.aws-sam/',
      '**/test-results/',
      '**/playwright-report/',
      'packages/web/public/sample/',
    ],
  },

  js.configs.recommended,

  // Defaults for every file in the repo.
  {
    languageOptions: {
      // 'latest' rather than a pinned year: the core package imports
      // skills.json with an import attribute, which is ES2025.
      ecmaVersion: 'latest',
      sourceType: 'module',
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      // Unused values are a bug signal, but an intentionally ignored argument
      // or caught error is not: mark those with a leading underscore.
      'no-unused-vars': [
        'error',
        {
          args: 'after-used',
          argsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
        },
      ],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'prefer-const': 'error',
      'object-shorthand': ['error', 'properties'],
      'no-implicit-coercion': 'error',
      'no-return-await': 'error',
      'require-await': 'error',
      // Awaiting inside a loop is usually accidental serialisation; the ingest
      // adapters that genuinely need it (rate limits) opt out per-line.
      'no-await-in-loop': 'warn',
      curly: ['error', 'all'],
    },
  },

  // Node: shared code, ingest Lambdas, infra helpers and tooling config.
  {
    files: [
      'packages/core/**/*.js',
      'packages/ingest/**/*.js',
      'infra/**/*.js',
      '*.config.js',
      // Each workspace's own tooling config — vite.config.js,
      // playwright.config.js — runs in Node, not in the browser, even though it
      // sits inside packages/web.
      'packages/*/*.config.js',
      'scripts/**/*.js',
    ],
    languageOptions: {
      globals: globals.node,
    },
  },

  // The ingest package logs to stdout on purpose: CloudWatch is the sink and
  // structured JSON lines are the agreed log format (see DESIGN.md).
  {
    files: ['packages/ingest/**/*.js'],
    rules: {
      'no-console': 'off',
    },
  },

  // Browser code.
  {
    files: ['packages/web/**/*.{js,jsx}'],
    languageOptions: {
      globals: globals.browser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    rules: {
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },

  // Tests may do things production code may not.
  {
    files: ['**/*.test.js', '**/*.test.jsx', '**/tests/**/*.js', '**/fixtures/**/*.js'],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      'no-await-in-loop': 'off',
      // A test double standing in for an async interface has to return a
      // promise, and padding it with a pointless `await` to satisfy the rule
      // would make the stubs harder to read, not safer.
      'require-await': 'off',
    },
  },

  prettier,
];

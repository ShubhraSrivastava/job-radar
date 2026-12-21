// @ts-check

import '@testing-library/jest-dom/vitest';

import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

/**
 * Shared setup for the component tests.
 *
 * `cleanup` unmounts between tests. Vitest's `globals` are off in this repo, so
 * Testing Library's automatic cleanup — which hooks a global `afterEach` — never
 * runs, and without this every test would render into a document still holding
 * the previous one's markup. The symptom is `getByRole` finding two matches in
 * the second test of a file, which reads as a component bug and is not one.
 */
afterEach(() => {
  cleanup();
});

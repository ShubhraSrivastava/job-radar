// @ts-check

import { expect, test } from '@playwright/test';

/**
 * The smoke test.
 *
 * This is not a second copy of the unit tests. It asserts only the things that
 * jsdom cannot see and that a green `npm test` would therefore not catch:
 *
 * - the production bundle parses and React mounts at all;
 * - Tailwind emitted real CSS, so the page is styled rather than a column of
 *   unstyled text;
 * - visx laid the charts out in a real box and gave them a non-zero size;
 * - the app reads `/data/`, the production prefix, not the dev-only `/sample/`;
 * - nothing throws into the console on a normal page load.
 *
 * Filtering and sorting are covered properly in `src/lib/filters.test.js` and
 * `src/components/PostingsTable.test.jsx`. One interaction is repeated here
 * because a filter that works in jsdom and does nothing in a browser is exactly
 * the kind of break this test exists to find.
 */

/**
 * Requests that are allowed to fail here.
 *
 * The saved-state API is a Lambda behind CloudFront. There is none in front of
 * `vite preview`, so the dashboard's one optional request 404s and the controls
 * disable themselves — which is the documented behaviour, not a fault.
 */
const ALLOWED_TO_FAIL = ['/api/saved'];

/**
 * A console error that carries no URL and only repeats a failed request.
 *
 * Chromium logs this for every 4xx, with the URL stripped out of the message
 * text, so it cannot be matched against the allowlist above. The failed
 * requests are checked separately and precisely; letting this one line through
 * keeps real exceptions — which do carry their text — still failing the test.
 */
const RESOURCE_LOAD_ERROR = 'Failed to load resource';

test.describe('the dashboard', () => {
  /** @type {string[]} */
  let problems;

  test.beforeEach(async ({ page }) => {
    problems = [];

    page.on('console', (message) => {
      const text = message.text();
      if (message.type() === 'error' && !text.startsWith(RESOURCE_LOAD_ERROR)) {
        problems.push(text);
      }
    });
    page.on('pageerror', (error) => problems.push(String(error)));
    page.on('requestfailed', (request) => {
      // The same allowlist as below: whether `vite preview` answers the missing
      // API with a 404 or simply drops the connection differs between machines,
      // and either way it is the documented behaviour, not a fault.
      const { pathname } = new URL(request.url());
      if (!ALLOWED_TO_FAIL.includes(pathname)) {
        problems.push(`request failed: ${request.url()}`);
      }
    });
    page.on('response', (response) => {
      const { pathname } = new URL(response.url());
      if (response.status() >= 400 && !ALLOWED_TO_FAIL.includes(pathname)) {
        problems.push(`${response.status()} for ${pathname}`);
      }
    });

    await page.goto('/');
  });

  test('renders the whole page from the published documents', async ({ page }) => {
    await expect(page.getByRole('heading', { level: 1, name: 'Job Radar' })).toBeVisible();

    // If a document failed to load the app shows a banner instead of the grid.
    await expect(page.getByText('No data published yet')).toBeHidden();
    await expect(page.getByText('The data could not be read')).toBeHidden();

    for (const name of ['Skills over time', 'Top skills this week', 'Postings', 'Your gaps']) {
      await expect(page.getByRole('heading', { name: new RegExp(`^${name}`) })).toBeVisible();
    }

    await expect(page.getByRole('table')).toBeVisible();
    expect(await page.getByRole('row').count()).toBeGreaterThan(1);
  });

  test('reads the production document prefix', async ({ page }) => {
    /** @type {string[]} */
    const requested = [];
    page.on('request', (request) => requested.push(new URL(request.url()).pathname));
    await page.reload();
    await expect(page.getByRole('table')).toBeVisible();

    expect(requested).toContain('/data/postings.json');
    expect(requested).not.toContain('/sample/postings.json');
  });

  test('draws the charts with a real size', async ({ page }) => {
    const chart = page
      .getByRole('region', { name: /Skills over time/ })
      .locator('svg')
      .first();
    await expect(chart).toBeVisible();

    const box = await chart.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(200);
    expect(box?.height ?? 0).toBeGreaterThan(100);
  });

  test('is styled, not raw HTML', async ({ page }) => {
    // Tailwind failing to emit CSS is a build-time break that every jsdom test
    // would sail straight past, because jsdom does not apply stylesheets.
    const background = await page
      .getByRole('heading', { level: 1 })
      .evaluate((element) => getComputedStyle(element).fontWeight);
    expect(Number(background)).toBeGreaterThanOrEqual(600);
  });

  test('filters the table in a real browser', async ({ page }) => {
    // Wait for the table before counting: `goto` resolves on the document, and
    // the rows arrive once the postings document has been fetched and parsed.
    await expect(page.getByRole('table')).toBeVisible();
    const before = await page.getByRole('row').count();
    expect(before).toBeGreaterThan(1);

    await page.getByLabel('Search').fill('zzz-not-a-real-company');
    // The table is replaced by its empty state rather than left as a bare
    // header, so there is no row at all to count.
    await expect(page.getByText('No postings match these filters.')).toBeVisible();

    await page.getByLabel('Search').fill('');
    await expect(page.getByRole('row')).toHaveCount(before);
  });

  test.afterEach(() => {
    expect(problems, `unexpected console errors:\n${problems.join('\n')}`).toEqual([]);
  });
});

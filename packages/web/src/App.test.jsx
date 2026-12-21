// @ts-check

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App, firstProblem } from './App.jsx';
import { posting, series } from './lib/helpers.test-support.js';
import { STORAGE_KEY } from './lib/my-skills.js';

/**
 * The three documents, in the shapes the publisher writes.
 *
 * Built from the real schemas via the shared builders, so a change to the
 * published contract breaks these tests rather than slipping past them.
 */
const documents = {
  'postings.json': {
    contractVersion: 1,
    generatedAt: '2026-12-20T10:00:00.000Z',
    count: 2,
    postings: [
      posting({
        id: 'greenhouse:1',
        title: 'Backend Engineer',
        company: 'Zerodha',
        city: 'Pune',
        skills: ['Node.js', 'AWS'],
        postedAt: '2026-12-10T00:00:00.000Z',
      }),
      posting({
        id: 'greenhouse:2',
        title: 'Frontend Engineer',
        company: 'Databricks',
        city: 'Bengaluru',
        skills: ['React'],
        postedAt: '2026-12-19T00:00:00.000Z',
      }),
    ],
  },
  'trends.json': {
    contractVersion: 1,
    generatedAt: '2026-12-20T10:00:00.000Z',
    windowDays: 90,
    skills: [
      { skill: 'React', total: 40, change30d: 0.2, series: series(Array(30).fill(1)) },
      { skill: 'AWS', total: 20, change30d: null, series: series(Array(30).fill(1)) },
      { skill: 'Node.js', total: 10, change30d: null, series: series(Array(30).fill(1)) },
    ],
  },
  'meta.json': {
    contractVersion: 1,
    generatedAt: '2026-12-20T10:00:00.000Z',
    sources: [
      {
        source: 'greenhouse',
        lastSuccessAt: '2026-12-20T09:00:00.000Z',
        lastRunCount: 2,
        status: 'ok',
      },
    ],
  },
};

/**
 * Stub `fetch` for both the documents and the saved-state API.
 *
 * @param {{ savedFails?: boolean, saved?: unknown[], missing?: boolean }} [options] - behaviour
 * @returns {{ calls: { url: string, method: string }[] }} what was requested
 */
function stubFetch({ savedFails = false, saved = [], missing = false } = {}) {
  /** @type {{ url: string, method: string }[]} */
  const calls = [];
  const savedNow = saved;
  const putResponse = {
    postingId: 'greenhouse:2',
    status: 'applied',
    note: null,
    updatedAt: '2026-12-20T10:00:00.000Z',
  };

  vi.stubGlobal(
    'fetch',
    async (/** @type {string} */ url, /** @type {RequestInit} */ init = {}) => {
      calls.push({ url, method: init.method ?? 'GET' });

      if (url.startsWith('/api/')) {
        if (savedFails) {
          return { ok: false, status: 403, headers: new Headers(), json: async () => ({}) };
        }
        // A PUT answers with the stored state; a GET answers with the list.
        // The list starts empty unless a test says otherwise, so that clicking
        // a status button is a PUT rather than a DELETE clearing an existing one.
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => (init.method === 'PUT' ? putResponse : { saved: savedNow }),
        };
      }

      const name = /** @type {keyof typeof documents} */ (url.split('/').pop() ?? '');
      if (missing || !(name in documents)) {
        return { ok: false, status: 403, headers: new Headers(), json: async () => ({}) };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => documents[name],
      };
    },
  );

  return { calls };
}

/** @returns {void} nothing */
function renderApp() {
  // retry off and a fresh client per test: otherwise a failure is retried into
  // the next test and the cache leaks between them.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('App', () => {
  it('shows the postings once the documents load', async () => {
    stubFetch();
    renderApp();

    expect(await screen.findByRole('link', { name: 'Frontend Engineer' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Backend Engineer' })).toBeVisible();
  });

  it('narrows the table as you type', async () => {
    const user = userEvent.setup();
    stubFetch();
    renderApp();
    await screen.findByRole('link', { name: 'Frontend Engineer' });

    await user.type(screen.getByRole('searchbox', { name: /Search/ }), 'zerodha');

    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Frontend Engineer' })).toBeNull();
    });
    expect(screen.getByRole('link', { name: 'Backend Engineer' })).toBeVisible();
  });

  it('reports how many of the postings are showing', async () => {
    const user = userEvent.setup();
    stubFetch();
    renderApp();
    await screen.findByText('2 postings');

    await user.type(screen.getByRole('searchbox', { name: /Search/ }), 'zerodha');
    expect(await screen.findByText('1 of 2 postings')).toBeVisible();
  });

  it('filters by skill when a bar is clicked', async () => {
    const user = userEvent.setup();
    stubFetch();
    renderApp();
    await screen.findByRole('link', { name: 'Frontend Engineer' });

    // The bar chart is a control, not a picture.
    await user.click(screen.getByRole('img', { name: /Top skills this week/ }));
    expect(screen.getByRole('link', { name: 'Frontend Engineer' })).toBeVisible();
  });

  it('clears filters when asked', async () => {
    const user = userEvent.setup();
    stubFetch();
    renderApp();
    await screen.findByRole('link', { name: 'Frontend Engineer' });

    await user.type(screen.getByRole('searchbox', { name: /Search/ }), 'zerodha');
    await user.click(await screen.findByRole('button', { name: /Clear 1 filter/ }));

    expect(await screen.findByRole('link', { name: 'Frontend Engineer' })).toBeVisible();
  });

  it('writes a status change through the API', async () => {
    const user = userEvent.setup();
    const { calls } = stubFetch();
    renderApp();
    await screen.findByRole('link', { name: 'Frontend Engineer' });

    await user.click(screen.getByRole('button', { name: /applied Frontend Engineer/i }));

    await waitFor(() => {
      expect(calls.some((call) => call.method === 'PUT')).toBe(true);
    });
    const put = calls.find((call) => call.method === 'PUT');
    expect(put?.url).toBe('/api/saved/greenhouse%3A2');
  });

  it('turns the status buttons off, with a reason, when the API refuses', async () => {
    stubFetch({ savedFails: true });
    renderApp();
    await screen.findByRole('link', { name: 'Frontend Engineer' });

    expect(await screen.findByText(/Saved state is unavailable here/i)).toBeVisible();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /applied Frontend Engineer/i })).toBeDisabled();
    });
  });

  it('still shows the postings when the saved API is down', async () => {
    // The dashboard is readable without the one writable thing in it.
    stubFetch({ savedFails: true });
    renderApp();
    expect(await screen.findByRole('link', { name: 'Frontend Engineer' })).toBeVisible();
  });

  it('explains an empty bucket instead of showing a quiet job market', async () => {
    stubFetch({ missing: true });
    renderApp();

    expect(await screen.findByText(/No data published yet/i)).toBeVisible();
    expect(screen.getByText(/npm run local:ingest/)).toBeVisible();
  });

  it('shows your gaps once you have picked a skill', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(['React']));
    stubFetch();
    renderApp();
    await screen.findByRole('link', { name: 'Frontend Engineer' });

    const gaps = screen.getByRole('region', { name: /Your gaps/i, hidden: true });
    expect(within(gaps).getByText(/Asked for, not on your list/)).toBeVisible();
  });

  it('asks you to pick skills before offering gaps', async () => {
    stubFetch();
    renderApp();
    await screen.findByRole('link', { name: 'Frontend Engineer' });

    expect(screen.getByText(/Pick your skills above/i)).toBeVisible();
  });

  it('reads the documents from sample/ in a dev build', async () => {
    const { calls } = stubFetch();
    renderApp();
    await screen.findByRole('link', { name: 'Frontend Engineer' });

    expect(calls.map((call) => call.url)).toContain('/sample/postings.json');
  });
});

describe('firstProblem', () => {
  it('is null when the required documents loaded', () => {
    expect(firstProblem([{ ok: true }, { ok: true }, { ok: true }])).toBeNull();
  });

  it('reports a missing postings document', () => {
    expect(
      firstProblem([{ ok: false, reason: 'not published', missing: true }, { ok: true }]),
    ).toEqual({ reason: 'not published', missing: true });
  });

  it('ignores a meta failure, which costs only the source panel', () => {
    expect(
      firstProblem([{ ok: true }, { ok: true }, { ok: false, reason: 'gone', missing: true }]),
    ).toBeNull();
  });

  it('is null while the documents are still loading', () => {
    expect(firstProblem([undefined, undefined, undefined])).toBeNull();
  });
});

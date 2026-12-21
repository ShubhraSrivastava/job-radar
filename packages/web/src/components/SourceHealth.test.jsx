// @ts-check

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SourceHealth } from './SourceHealth.jsx';

/**
 * @param {Partial<import('@job-radar/core').SourceStatus>[]} sources - the source rows
 * @returns {import('@job-radar/core').MetaDocument} a meta document
 */
function meta(sources) {
  return {
    contractVersion: 1,
    generatedAt: '2026-12-20T10:00:00.000Z',
    sources: sources.map((source) => ({
      source: 'adzuna',
      lastSuccessAt: '2026-12-20T09:00:00.000Z',
      lastRunCount: 12,
      status: 'ok',
      ...source,
    })),
  };
}

describe('SourceHealth', () => {
  it('lists each source with its status in words', () => {
    // Never colour alone: "is that dot amber or green" is not a question a
    // dashboard should ask of its reader.
    render(<SourceHealth meta={meta([{ source: 'adzuna', status: 'ok' }])} />);
    expect(screen.getByText('adzuna')).toBeVisible();
    expect(screen.getByText('ok')).toBeVisible();
  });

  it('explains a stale source rather than only labelling it', () => {
    render(
      <SourceHealth meta={meta([{ source: 'greenhouse', status: 'stale', error: 'HTTP 503' }])} />,
    );
    expect(screen.getByText(/showing the previous run/i)).toBeVisible();
    expect(screen.getByText(/HTTP 503/)).toBeVisible();
  });

  it('says a source has never run', () => {
    // lastRunCount 0 as well: a source that has never succeeded cannot have
    // returned 12 postings, and the builder's default made the row nonsense.
    render(
      <SourceHealth meta={meta([{ status: 'failed', lastSuccessAt: null, lastRunCount: 0 }])} />,
    );
    expect(screen.getByText('never')).toBeVisible();
    expect(screen.getByText(/never completed a run/i)).toBeVisible();
  });

  it('does not explain a disabled source as a fault', () => {
    render(<SourceHealth meta={meta([{ source: 'lever', status: 'disabled' }])} />);
    expect(screen.getByText('disabled')).toBeVisible();
    expect(screen.queryByText(/never completed a run/i)).toBeNull();
  });

  it('warns when part of a healthy source failed', () => {
    // The case the whole failedRequests field exists for: the source reports ok
    // and quietly returns less than it should, usually a retired board.
    render(
      <SourceHealth meta={meta([{ source: 'greenhouse', status: 'ok', failedRequests: 2 }])} />,
    );
    expect(screen.getByText(/greenhouse: 2 request\(s\) failed/i)).toBeVisible();
  });

  it('says nothing about failed requests when there are none', () => {
    render(<SourceHealth meta={meta([{ status: 'ok' }])} />);
    expect(screen.queryByText(/request\(s\) failed/i)).toBeNull();
  });

  it('says when source health itself is unavailable', () => {
    render(<SourceHealth meta={null} />);
    expect(screen.getByText(/unavailable/i)).toBeVisible();
  });

  it('shows when the data was published', () => {
    render(<SourceHealth meta={meta([{ status: 'ok' }])} />);
    expect(screen.getByText(/Published/)).toBeVisible();
  });
});

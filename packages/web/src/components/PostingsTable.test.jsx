// @ts-check

import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { posting } from '../lib/helpers.test-support.js';
import { PostingsTable } from './PostingsTable.jsx';

const rows = [
  posting({
    id: 'greenhouse:1',
    title: 'Backend Engineer',
    company: 'Zerodha',
    postedAt: '2026-12-10T00:00:00.000Z',
    skills: ['Node.js'],
  }),
  posting({
    id: 'greenhouse:2',
    title: 'Frontend Engineer',
    company: 'Databricks',
    postedAt: '2026-12-19T00:00:00.000Z',
    skills: ['React'],
  }),
];

/**
 * @param {Partial<Parameters<typeof PostingsTable>[0]>} [props] - overrides
 * @returns {{ onSetStatus: ReturnType<typeof vi.fn> }} the spy
 */
function renderTable(props = {}) {
  const onSetStatus = vi.fn();
  render(<PostingsTable postings={rows} saved={new Map()} onSetStatus={onSetStatus} {...props} />);
  return { onSetStatus };
}

/** @returns {string[]} the role titles, in the order shown */
function titlesInOrder() {
  return within(screen.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0]?.textContent?.trim() ?? '');
}

describe('PostingsTable', () => {
  it('renders one row per posting', () => {
    renderTable();
    expect(screen.getAllByRole('row')).toHaveLength(rows.length + 1);
  });

  it('links each title to the advert, safely', () => {
    renderTable();
    const link = screen.getByRole('link', { name: 'Backend Engineer' });
    expect(link).toHaveAttribute('href', 'https://example.com/jobs/1');
    // noopener, because target=_blank without it hands the opened page a
    // reference back to this one.
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('shows the newest posting first without being asked', () => {
    // A job radar is read for what is new.
    renderTable();
    expect(titlesInOrder()[0]).toContain('Frontend Engineer');
  });

  it('re-sorts when a column header is clicked', async () => {
    const user = userEvent.setup();
    renderTable();

    await user.click(screen.getByRole('button', { name: /Company/ }));
    expect(titlesInOrder()[0]).toContain('Frontend Engineer');

    await user.click(screen.getByRole('button', { name: /Company/ }));
    expect(titlesInOrder()[0]).toContain('Backend Engineer');
  });

  it('announces the sort to a screen reader, not only with an arrow', async () => {
    const user = userEvent.setup();
    renderTable();

    await user.click(screen.getByRole('button', { name: /Company/ }));
    expect(screen.getByRole('columnheader', { name: /Company/ })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
  });

  it('marks the filtered skills in each row', () => {
    renderTable({ highlightSkills: ['React'] });
    expect(screen.getByText('React')).toBeVisible();
  });

  it('says so when nothing matches, rather than showing an empty table', () => {
    renderTable({ postings: [] });
    expect(screen.getByText(/No postings match these filters/i)).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('passes a status change up', async () => {
    const user = userEvent.setup();
    const { onSetStatus } = renderTable();

    await user.click(screen.getByRole('button', { name: /saved Backend Engineer/i }));
    expect(onSetStatus).toHaveBeenCalledWith('greenhouse:1', 'saved');
  });

  it('shows the stored status for a posting', () => {
    renderTable({
      saved: new Map([
        [
          'greenhouse:1',
          {
            postingId: 'greenhouse:1',
            status: /** @type {const} */ ('applied'),
            note: null,
            updatedAt: '2026-12-20T10:00:00.000Z',
          },
        ],
      ]),
    });
    expect(screen.getByRole('button', { name: /applied Backend Engineer/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('turns the status buttons off when the API is unreachable', () => {
    renderTable({ savedDisabled: true });
    expect(screen.getByRole('button', { name: /saved Backend Engineer/i })).toBeDisabled();
  });

  it('marks remote postings', () => {
    renderTable({ postings: [posting({ remote: true })] });
    expect(screen.getByText('remote')).toBeVisible();
  });

  it('shows a salary when there is one', () => {
    renderTable({
      postings: [
        posting({ salary: { min: 2_500_000, max: null, currency: 'INR', period: 'year' } }),
      ],
    });
    expect(screen.getByText(/₹25L a year/)).toBeVisible();
  });

  it('gives the table a caption for screen readers', () => {
    renderTable();
    expect(screen.getByRole('table')).toHaveAccessibleName(/2 job postings/);
  });
});

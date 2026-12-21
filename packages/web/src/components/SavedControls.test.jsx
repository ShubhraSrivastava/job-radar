// @ts-check

import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { SavedControls } from './SavedControls.jsx';

/**
 * @param {Partial<Parameters<typeof SavedControls>[0]>} [props] - overrides
 * @returns {{ onSetStatus: ReturnType<typeof vi.fn> }} the spy
 */
function renderControls(props = {}) {
  const onSetStatus = vi.fn();
  render(
    <SavedControls
      postingId="greenhouse:1"
      postingTitle="Senior Frontend Engineer"
      status={null}
      onSetStatus={onSetStatus}
      {...props}
    />,
  );
  return { onSetStatus };
}

describe('SavedControls', () => {
  it('offers one button per status', () => {
    renderControls();
    expect(screen.getByRole('button', { name: /saved Senior Frontend Engineer/i })).toBeVisible();
    expect(screen.getByRole('button', { name: /applied Senior Frontend Engineer/i })).toBeVisible();
    expect(screen.getByRole('button', { name: /ignored Senior Frontend Engineer/i })).toBeVisible();
  });

  it('names the posting in each button, not just the status', () => {
    // Six identical "Save" buttons down a column tell a screen reader nothing.
    renderControls();
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveAccessibleName(/Senior Frontend Engineer/);
    }
  });

  it('marks the current status as pressed, in the accessibility tree', () => {
    renderControls({ status: 'applied' });
    expect(screen.getByRole('button', { name: /applied/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: /saved Senior/i })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('sets a status when one is clicked', async () => {
    const user = userEvent.setup();
    const { onSetStatus } = renderControls();

    await user.click(screen.getByRole('button', { name: /applied/i }));
    expect(onSetStatus).toHaveBeenCalledWith('greenhouse:1', 'applied');
  });

  it('clears the status when the active one is clicked again', async () => {
    const user = userEvent.setup();
    const { onSetStatus } = renderControls({ status: 'applied' });

    await user.click(screen.getByRole('button', { name: /applied/i }));
    expect(onSetStatus).toHaveBeenCalledWith('greenhouse:1', null);
  });

  it('is disabled, with a reason, when the API is unavailable', async () => {
    const user = userEvent.setup();
    const { onSetStatus } = renderControls({ disabled: true });

    const button = screen.getByRole('button', { name: /applied/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', expect.stringContaining('not available'));

    await user.click(button);
    expect(onSetStatus).not.toHaveBeenCalled();
  });

  it('groups the buttons under the posting, so the group is announced once', () => {
    renderControls();
    expect(
      screen.getByRole('group', { name: /Status for Senior Frontend Engineer/ }),
    ).toBeVisible();
  });
});

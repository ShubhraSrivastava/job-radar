// @ts-check

import { SAVED_STATUSES } from '@job-radar/core';

/**
 * Save, apply or ignore one posting.
 *
 * Three toggles rather than a dropdown: the whole interaction is one click, and
 * a dropdown would turn it into three. Clicking the active one clears it, which
 * is why `onSetStatus` takes a nullable status.
 *
 * Each button carries the posting's title in its accessible name. Six identical
 * "Save" buttons down a column are useless to a screen reader; "Save Senior
 * Frontend Engineer at Databricks" is not.
 *
 * @param {object} props - the props
 * @param {string} props.postingId - the posting
 * @param {string} props.postingTitle - its title, for the accessible name
 * @param {string | null} props.status - the current status
 * @param {boolean} [props.disabled] - whether the API is reachable
 * @param {(postingId: string, status: string | null) => void} props.onSetStatus - status change
 * @returns {import('react').ReactElement} the controls
 */
export function SavedControls({ postingId, postingTitle, status, disabled = false, onSetStatus }) {
  return (
    <div className="flex gap-1" role="group" aria-label={`Status for ${postingTitle}`}>
      {SAVED_STATUSES.map((candidate) => {
        const active = status === candidate;
        return (
          <button
            key={candidate}
            type="button"
            // aria-pressed, not a class alone: a toggle's state has to be in the
            // accessibility tree, not only in its colour.
            aria-pressed={active}
            disabled={disabled}
            title={disabled ? 'The saved-state API is not available here' : undefined}
            onClick={() => onSetStatus(postingId, active ? null : candidate)}
            className={`rounded border px-1.5 py-0.5 text-xs capitalize transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              active
                ? 'border-accent bg-accent/15 text-accent font-medium'
                : 'border-line text-muted hover:border-accent/50 hover:text-ink'
            }`}
          >
            <span aria-hidden="true">{candidate}</span>
            <span className="sr-only">{`${candidate} ${postingTitle}`}</span>
          </button>
        );
      })}
    </div>
  );
}

// @ts-check

import { useId } from 'react';

import { activeFilterCount } from '../lib/filters.js';

/**
 * The filter panel.
 *
 * Native `<select multiple>` and checkboxes rather than custom widgets. They are
 * keyboard-operable, screen-reader-correct and touch-friendly for free, which a
 * hand-built combobox is only after a great deal of work. The one place this
 * costs something is the skill picker, where a type-ahead would be nicer — noted
 * for later rather than half-built now.
 *
 * @param {object} props - the props
 * @param {import('../lib/filters.js').Filters} props.filters - the current filters
 * @param {ReturnType<typeof import('../lib/filters.js').filterOptions>} props.options - what to offer
 * @param {(filters: import('../lib/filters.js').Filters) => void} props.onChange - filter change
 * @param {number} props.showing - how many postings match
 * @param {number} props.total - how many there are
 * @returns {import('react').ReactElement} the panel
 */
export function Filters({ filters, options, onChange, showing, total }) {
  const textId = useId();
  const active = activeFilterCount(filters);

  /**
   * @param {Partial<import('../lib/filters.js').Filters>} patch - what changed
   * @returns {void} nothing
   */
  const set = (patch) => onChange({ ...filters, ...patch });

  return (
    <search className="border-line bg-raised space-y-3 rounded-lg border p-3">
      <div>
        <label htmlFor={textId} className="text-muted mb-1 block text-xs font-medium">
          Search
        </label>
        <input
          id={textId}
          type="search"
          value={filters.text}
          onChange={(event) => set({ text: event.target.value })}
          placeholder="react bengaluru"
          className="border-line bg-surface w-full rounded border px-2 py-1.5 text-sm"
        />
      </div>

      <MultiSelect
        label="Skills (all of them)"
        values={filters.skills}
        options={options.skills}
        onChange={(skills) => set({ skills })}
      />

      <div className="grid grid-cols-2 gap-3">
        <MultiSelect
          label="City"
          values={filters.cities}
          options={options.cities}
          onChange={(cities) => set({ cities })}
        />
        <MultiSelect
          label="Level"
          values={filters.seniorities}
          options={options.seniorities}
          onChange={(seniorities) => set({ seniorities })}
        />
        <MultiSelect
          label="Company"
          values={filters.companies}
          options={options.companies}
          onChange={(companies) => set({ companies })}
        />
        <MultiSelect
          label="Source"
          values={filters.sources}
          options={options.sources}
          onChange={(sources) => set({ sources })}
        />
      </div>

      <div className="space-y-1.5">
        <Check
          label="Remote only"
          checked={filters.remoteOnly}
          onChange={(remoteOnly) => set({ remoteOnly })}
        />
        <Check
          label="Hide ignored"
          checked={filters.hideIgnored}
          onChange={(hideIgnored) => set({ hideIgnored })}
        />
      </div>

      <div className="border-line flex items-center justify-between border-t pt-2">
        {/*
          aria-live, because the count changes as a result of typing elsewhere.
          Without it a screen-reader user filters and hears nothing happen.
        */}
        <p className="text-muted text-xs" aria-live="polite">
          {showing === total ? `${total} postings` : `${showing} of ${total} postings`}
        </p>
        {active > 0 ? (
          <button
            type="button"
            onClick={() =>
              onChange({
                ...filters,
                text: '',
                skills: [],
                cities: [],
                sources: [],
                seniorities: [],
                companies: [],
                remoteOnly: false,
              })
            }
            className="text-accent text-xs hover:underline"
          >
            Clear {active} filter{active === 1 ? '' : 's'}
          </button>
        ) : null}
      </div>
    </search>
  );
}

/**
 * @param {object} props - the props
 * @param {string} props.label - the field label
 * @param {string[]} props.values - the chosen values
 * @param {readonly string[]} props.options - every value on offer
 * @param {(values: string[]) => void} props.onChange - selection change
 * @returns {import('react').ReactElement} the field
 */
function MultiSelect({ label, values, options, onChange }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-muted mb-1 block text-xs font-medium">
        {label}
        {values.length > 0 ? <span className="text-accent"> ({values.length})</span> : null}
      </label>
      <select
        id={id}
        multiple
        value={values}
        disabled={options.length === 0}
        onChange={(event) =>
          onChange([...event.target.selectedOptions].map((option) => option.value))
        }
        className="border-line bg-surface h-24 w-full rounded border px-1.5 py-1 text-sm disabled:opacity-50"
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * @param {object} props - the props
 * @param {string} props.label - the label
 * @param {boolean} props.checked - whether it is on
 * @param {(checked: boolean) => void} props.onChange - change handler
 * @returns {import('react').ReactElement} the checkbox
 */
function Check({ label, checked, onChange }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="accent-accent"
      />
      {label}
    </label>
  );
}

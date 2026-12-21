// @ts-check

import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_datetime,
  sortFn_text,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';

import { formatSalary, timeAgo } from '../lib/format.js';
import { SavedControls } from './SavedControls.jsx';

/**
 * The postings table.
 *
 * TanStack Table v9 is headless: it owns sorting and the row model, this file
 * owns every element, class and aria attribute. Two v9 rules shape the code
 * below, both from the library's own guidance:
 *
 *  - Optional behaviour exists only once its feature is registered. Sorting
 *    needs `rowSortingFeature` plus `createSortedRowModel()`, and the comparators
 *    are registered by name rather than pulled in wholesale, so the bundle
 *    carries two rather than six.
 *  - `features` and `columns` must be stable between renders. Both are built at
 *    module scope here; defining them inside the component would rebuild the row
 *    model on every keystroke in the filter box.
 *
 * Filtering is deliberately *not* a table feature. It happens in `filterPostings`
 * before the data arrives, because the same filtered list feeds the charts and
 * the counts, and having two sources of truth for "which postings are showing"
 * is how those disagree.
 */

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { text: sortFn_text, datetime: sortFn_datetime },
});

/**
 * Typed against the published posting, so `helper.accessor('titel')` is a type
 * error rather than a column that silently renders nothing. The cast is how the
 * library's two generic parameters are supplied from JSDoc.
 *
 * @type {import('@tanstack/react-table').ColumnHelper<typeof features, import('@job-radar/core').PublishedPosting>}
 */
const helper = createColumnHelper();

/*
 * Comparators are passed as functions rather than by the string names registered
 * in `sortFns` above. Both are supported — `SortFnOption` is 'auto', a
 * registered key, or a `SortFn` — and the function form is checked by the type
 * system, where a misspelled key is only caught at runtime.
 */
const columns = helper.columns([
  helper.accessor('title', { header: 'Role', sortFn: sortFn_text }),
  helper.accessor('company', { header: 'Company', sortFn: sortFn_text }),
  helper.accessor('location', { header: 'Location', sortFn: sortFn_text }),
  helper.accessor('postedAt', { header: 'Posted', sortFn: sortFn_datetime }),
  helper.display({ id: 'skills', header: 'Skills' }),
  helper.display({ id: 'saved', header: 'Status' }),
]);

/** Sorted newest first: a job radar is read for what is new. */
const DEFAULT_SORT = [{ id: 'postedAt', desc: true }];

/**
 * @param {object} props - the props
 * @param {import('@job-radar/core').PublishedPosting[]} props.postings - the filtered postings
 * @param {Map<string, import('@job-radar/core').SavedState>} props.saved - saved state by posting id
 * @param {(postingId: string, status: string | null) => void} props.onSetStatus - status change
 * @param {string[]} [props.highlightSkills] - skills to mark, normally the chosen filters
 * @param {boolean} [props.savedDisabled] - whether the status buttons can be used
 * @returns {import('react').ReactElement} the table
 */
export function PostingsTable({
  postings,
  saved,
  onSetStatus,
  highlightSkills = [],
  savedDisabled = false,
}) {
  const table = useTable({
    features,
    columns,
    data: postings,
    initialState: { sorting: DEFAULT_SORT },
  });
  const highlighted = new Set(highlightSkills);

  if (postings.length === 0) {
    return (
      <p className="text-muted border-line rounded-lg border border-dashed py-12 text-center text-sm">
        No postings match these filters.
      </p>
    );
  }

  return (
    <div className="border-line overflow-x-auto rounded-lg border">
      <table className="w-full border-collapse text-left text-sm">
        <caption className="sr-only">
          {postings.length} job postings matching the current filters
        </caption>
        <thead className="bg-raised border-line border-b">
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => {
                const sortable = header.column.getCanSort();
                const sorted = header.column.getIsSorted();
                return (
                  <th
                    key={header.id}
                    scope="col"
                    // aria-sort is what a screen reader announces; the arrow is
                    // only for people who can see it.
                    aria-sort={
                      sorted === 'asc'
                        ? 'ascending'
                        : sorted === 'desc'
                          ? 'descending'
                          : sortable
                            ? 'none'
                            : undefined
                    }
                    className="text-muted px-3 py-2 text-xs font-medium whitespace-nowrap"
                  >
                    {sortable ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className="hover:text-ink inline-flex items-center gap-1"
                      >
                        {String(header.column.columnDef.header)}
                        <span aria-hidden="true" className="text-[10px]">
                          {sorted === 'asc' ? '▲' : sorted === 'desc' ? '▼' : '↕'}
                        </span>
                      </button>
                    ) : (
                      String(header.column.columnDef.header)
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => {
            const posting = /** @type {import('@job-radar/core').PublishedPosting} */ (
              row.original
            );
            const state = saved.get(posting.id);
            const salary = formatSalary(posting.salary);

            return (
              <tr
                key={row.id}
                className={`border-line border-b last:border-0 ${
                  state?.status === 'applied' ? 'bg-rising/5' : ''
                }`}
              >
                <td className="px-3 py-2.5 align-top">
                  <a
                    href={posting.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-ink hover:text-accent font-medium underline-offset-2 hover:underline"
                  >
                    {posting.title}
                  </a>
                  {salary ? <div className="text-muted mt-0.5 text-xs">{salary}</div> : null}
                </td>
                <td className="text-muted px-3 py-2.5 align-top">{posting.company}</td>
                <td className="text-muted px-3 py-2.5 align-top">
                  {posting.location ?? '—'}
                  {posting.remote ? (
                    <span className="text-rising ml-1.5 text-xs font-medium">remote</span>
                  ) : null}
                </td>
                <td className="text-muted px-3 py-2.5 align-top whitespace-nowrap">
                  <time dateTime={posting.postedAt}>{timeAgo(posting.postedAt)}</time>
                </td>
                <td className="px-3 py-2.5 align-top">
                  <ul className="flex flex-wrap gap-1">
                    {posting.skills.map((skill) => (
                      <li
                        key={skill}
                        className={`rounded px-1.5 py-0.5 text-xs ${
                          highlighted.has(skill)
                            ? 'bg-accent/15 text-accent font-medium'
                            : 'bg-line/60 text-muted'
                        }`}
                      >
                        {skill}
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="px-3 py-2.5 align-top">
                  <SavedControls
                    postingId={posting.id}
                    postingTitle={posting.title}
                    status={state?.status ?? null}
                    disabled={savedDisabled}
                    onSetStatus={onSetStatus}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

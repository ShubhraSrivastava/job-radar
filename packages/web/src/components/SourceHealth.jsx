// @ts-check

import { timeAgo } from '../lib/format.js';

/**
 * Per-source "last updated" and status.
 *
 * The failure this exists to catch is the quiet one: ingestion stops, nothing
 * errors visibly, and the dashboard shows a flat week that looks like a slow job
 * market. A source line reading "failed, 3 days ago" is the difference between
 * noticing that and not.
 *
 * Status is never colour alone — each carries a word, because "is that dot amber
 * or green" is not a question a dashboard should ask of its reader.
 */

/** What each status means, in the reader's terms rather than the system's. */
const EXPLANATIONS = {
  ok: 'Updated normally.',
  stale: 'The last run failed; showing the previous run’s data.',
  failed: 'Has never completed a run.',
  disabled: 'Switched off in config/sources.json.',
};

const STYLES = {
  ok: 'text-rising',
  stale: 'text-warn',
  failed: 'text-falling',
  disabled: 'text-muted',
};

/**
 * @param {object} props - the props
 * @param {import('@job-radar/core').MetaDocument | null} props.meta - the meta document
 * @returns {import('react').ReactElement} the panel
 */
export function SourceHealth({ meta }) {
  if (!meta) {
    return <p className="text-muted text-sm">Source health is unavailable.</p>;
  }

  return (
    <div>
      <ul className="space-y-2">
        {meta.sources.map((source) => {
          const status = /** @type {keyof typeof STYLES} */ (source.status);
          return (
            <li key={source.source} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="flex items-baseline gap-2">
                <span className="text-ink font-medium capitalize">{source.source}</span>
                <span className={`text-xs font-medium ${STYLES[status] ?? 'text-muted'}`}>
                  {status}
                </span>
              </span>
              <span className="text-muted text-right text-xs">
                {source.lastSuccessAt ? (
                  <time dateTime={source.lastSuccessAt}>{timeAgo(source.lastSuccessAt)}</time>
                ) : (
                  'never'
                )}
                {source.lastRunCount > 0 ? ` · ${source.lastRunCount} postings` : ''}
              </span>
            </li>
          );
        })}
      </ul>

      {meta.sources.some((source) => source.status !== 'ok' && source.status !== 'disabled') ? (
        <dl className="border-line mt-3 space-y-1.5 border-t pt-3 text-xs">
          {meta.sources
            .filter((source) => source.status !== 'ok' && source.status !== 'disabled')
            .map((source) => (
              <div key={source.source}>
                <dt className="text-ink font-medium capitalize">{source.source}</dt>
                <dd className="text-muted">
                  {EXPLANATIONS[/** @type {keyof typeof EXPLANATIONS} */ (source.status)]}
                  {source.error ? ` ${source.error}` : ''}
                </dd>
              </div>
            ))}
        </dl>
      ) : null}

      {/*
        failedRequests on an otherwise healthy source means part of it is broken
        — most often a company retired its Greenhouse board. The source still
        reports ok, so without this line the loss is invisible.
      */}
      {meta.sources.some((source) => (source.failedRequests ?? 0) > 0) ? (
        <p className="text-warn mt-3 text-xs">
          {meta.sources
            .filter((source) => (source.failedRequests ?? 0) > 0)
            .map((source) => `${source.source}: ${source.failedRequests} request(s) failed`)
            .join('; ')}
          . Some boards may have been retired.
        </p>
      ) : null}

      <p className="text-muted mt-3 text-xs">
        Published <time dateTime={meta.generatedAt}>{timeAgo(meta.generatedAt)}</time>.
      </p>
    </div>
  );
}

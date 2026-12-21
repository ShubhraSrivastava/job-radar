// @ts-check

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';

import { clearSaved, listSaved, setSaved } from './api/saved.js';
import { Filters } from './components/Filters.jsx';
import { GapsPanel } from './components/GapsPanel.jsx';
import { MySkills } from './components/MySkills.jsx';
import { PostingsTable } from './components/PostingsTable.jsx';
import { SourceHealth } from './components/SourceHealth.jsx';
import { TopSkills } from './components/TopSkills.jsx';
import { TrendChart } from './components/TrendChart.jsx';
import { loadMeta, loadPostings, loadTrends } from './lib/documents.js';
import { EMPTY_FILTERS, filterOptions, filterPostings } from './lib/filters.js';
import { readMySkills, toggleSkill, writeMySkills } from './lib/my-skills.js';
import { topThisWeek, topTrends } from './lib/trends.js';

/**
 * The dashboard.
 *
 * Three static documents and one API. The documents are fetched once and
 * filtered in the browser — the whole published set is a couple of thousand rows
 * and filtering it in memory costs nothing, which is what keeps this project
 * free of a query API.
 *
 * The saved-state API is the only writable thing here and the only part that can
 * be unavailable on its own. It is treated as optional throughout: in `npm run
 * dev` there is no Lambda and no table, so the status buttons disable themselves
 * and say why, rather than failing on click.
 *
 * @returns {import('react').ReactElement} the dashboard
 */
export function App() {
  const queryClient = useQueryClient();

  const postingsQuery = useQuery({ queryKey: ['postings'], queryFn: () => loadPostings() });
  const trendsQuery = useQuery({ queryKey: ['trends'], queryFn: () => loadTrends() });
  const metaQuery = useQuery({ queryKey: ['meta'], queryFn: () => loadMeta() });

  const savedQuery = useQuery({
    queryKey: ['saved'],
    queryFn: () => listSaved(),
    // One retry, not three: when there is no API there is no API, and three
    // rounds of back-off just delay the disabled state by several seconds.
    retry: 1,
  });

  const [filters, setFilters] = useState(
    /** @type {import('./lib/filters.js').Filters} */ ({
      ...EMPTY_FILTERS,
      skills: [],
      cities: [],
      sources: [],
      seniorities: [],
      companies: [],
    }),
  );

  const [mySkills, setMySkills] = useState(() => readMySkills());
  const [persisted, setPersisted] = useState(true);

  const onToggleSkill = useCallback((/** @type {string} */ skill) => {
    setMySkills((current) => {
      const next = toggleSkill(current, skill);
      setPersisted(writeMySkills(next));
      return next;
    });
  }, []);

  const postings = postingsQuery.data?.ok ? postingsQuery.data.data.postings : [];
  const trends = trendsQuery.data?.ok ? trendsQuery.data.data : null;
  const meta = metaQuery.data?.ok ? metaQuery.data.data : null;

  const saved = useMemo(
    () => new Map((savedQuery.data ?? []).map((state) => [state.postingId, state])),
    [savedQuery.data],
  );

  const visible = useMemo(
    () => filterPostings(postings, filters, saved),
    [postings, filters, saved],
  );
  const options = useMemo(() => filterOptions(postings), [postings]);

  const onSetStatus = useCallback(
    async (/** @type {string} */ postingId, /** @type {string | null} */ status) => {
      try {
        if (status === null) {
          await clearSaved(postingId);
        } else {
          await setSaved({
            postingId,
            status: /** @type {import('@job-radar/core').SavedState['status']} */ (status),
          });
        }
      } finally {
        // Refetched rather than patched locally: the API is the owner of this
        // state, and a local guess that silently diverges from it is worse than
        // one extra request on a click.
        await queryClient.invalidateQueries({ queryKey: ['saved'] });
      }
    },
    [queryClient],
  );

  const onSelectSkill = useCallback((/** @type {string} */ skill) => {
    setFilters((current) =>
      current.skills.includes(skill) ? current : { ...current, skills: [...current.skills, skill] },
    );
  }, []);

  const loading = postingsQuery.isLoading || trendsQuery.isLoading;
  const problem = firstProblem([postingsQuery.data, trendsQuery.data, metaQuery.data]);

  return (
    <div className="mx-auto max-w-[1400px] p-4 sm:p-6">
      <header className="mb-6">
        <h1 className="text-ink text-xl font-semibold">Job Radar</h1>
        <p className="text-muted mt-0.5 text-sm">
          What Indian job adverts are asking for, and how it is changing.
        </p>
      </header>

      {loading ? <p className="text-muted text-sm">Loading…</p> : null}

      {problem ? (
        <div className="border-warn/40 bg-warn/5 mb-6 rounded-lg border p-4">
          <h2 className="text-ink text-sm font-medium">
            {problem.missing ? 'No data published yet' : 'The data could not be read'}
          </h2>
          <p className="text-muted mt-1 text-sm">{problem.reason}</p>
          {problem.missing ? (
            <p className="text-muted mt-2 text-sm">
              Run <code className="bg-line/50 rounded px-1">npm run local:ingest</code> to generate
              a sample, or wait for the first scheduled ingest after deploying.
            </p>
          ) : null}
        </div>
      ) : null}

      {/*
        Each section carries aria-labelledby. A <section> is exposed as a
        landmark only when it has an accessible name, so without this the
        headings are visible but the regions are not navigable.
      */}
      {!loading && !problem ? (
        <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
          <aside className="space-y-6">
            <Filters
              filters={filters}
              options={options}
              onChange={setFilters}
              showing={visible.length}
              total={postings.length}
            />

            <section className="border-line bg-raised rounded-lg border p-3">
              <MySkills mySkills={mySkills} onToggle={onToggleSkill} persisted={persisted} />
            </section>

            <section
              aria-labelledby="gaps-heading"
              className="border-line bg-raised rounded-lg border p-3"
            >
              <h2 id="gaps-heading" className="text-ink mb-2 text-sm font-medium">
                Your gaps
              </h2>
              <GapsPanel trends={trends} mySkills={mySkills} onSelectSkill={onSelectSkill} />
            </section>

            <section
              aria-labelledby="sources-heading"
              className="border-line bg-raised rounded-lg border p-3"
            >
              <h2 id="sources-heading" className="text-ink mb-2 text-sm font-medium">
                Sources
              </h2>
              <SourceHealth meta={meta} />
            </section>
          </aside>

          <main className="min-w-0 space-y-6">
            <section
              aria-labelledby="trend-heading"
              className="border-line bg-raised rounded-lg border p-4"
            >
              <h2 id="trend-heading" className="text-ink mb-3 text-sm font-medium">
                Skills over time
                <span className="text-muted ml-1.5 font-normal">
                  (postings in a rolling 7 days)
                </span>
              </h2>
              {trends ? (
                <TrendChart skills={topTrends(trends, { pinned: mySkills })} mySkills={mySkills} />
              ) : null}
            </section>

            <section
              aria-labelledby="week-heading"
              className="border-line bg-raised rounded-lg border p-4"
            >
              <h2 id="week-heading" className="text-ink mb-3 text-sm font-medium">
                Top skills this week
              </h2>
              {trends ? (
                <TopSkills
                  bars={topThisWeek(trends)}
                  mySkills={mySkills}
                  onSelect={onSelectSkill}
                />
              ) : null}
            </section>

            <section aria-labelledby="postings-heading">
              <h2 id="postings-heading" className="text-ink mb-3 text-sm font-medium">
                Postings
                {savedQuery.isError ? (
                  <span className="text-muted ml-2 text-xs font-normal">
                    Saved state is unavailable here, so the status buttons are off.
                  </span>
                ) : null}
              </h2>
              <PostingsTable
                postings={visible}
                saved={saved}
                onSetStatus={onSetStatus}
                highlightSkills={filters.skills}
                savedDisabled={savedQuery.isError}
              />
            </section>
          </main>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The first document that could not be read.
 *
 * Postings and trends are both required; a dashboard missing either is not worth
 * rendering. `meta` is not — losing the source panel is a smaller loss than
 * hiding everything — so a failure there is reported only if it is alone.
 *
 * @param {(undefined | { ok: boolean, reason?: string, missing?: boolean })[]} results - the loads
 * @returns {{ reason: string, missing: boolean } | null} the problem to show
 */
export function firstProblem(results) {
  const [postings, trends] = results;
  for (const result of [postings, trends]) {
    if (result && !result.ok) {
      return { reason: result.reason ?? 'unknown', missing: result.missing ?? false };
    }
  }
  return null;
}

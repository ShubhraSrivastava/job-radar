// @ts-check

import { SKILL_CATEGORIES, allSkills, skillCategory } from '@job-radar/core';
import { useMemo, useState } from 'react';

/**
 * Picking the skills you have.
 *
 * Grouped by the dictionary's own categories and collapsed by default. A flat
 * list of 116 checkboxes above the dashboard would bury everything else, and the
 * list is touched rarely — once at the start, then occasionally.
 *
 * @param {object} props - the props
 * @param {string[]} props.mySkills - the skills you have
 * @param {(skill: string) => void} props.onToggle - called when one is flipped
 * @param {boolean} [props.persisted] - whether the list could be saved
 * @returns {import('react').ReactElement} the picker
 */
export function MySkills({ mySkills, onToggle, persisted = true }) {
  // Closed by default, even with no skills picked. Open, it is 116 chips tall
  // and pushes the filters, the gaps panel and the source health below the fold
  // on first load — the three things the dashboard is actually for.
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const mine = new Set(mySkills);

  const grouped = useMemo(() => {
    const needle = query.trim().toLowerCase();
    /** @type {Map<string, string[]>} */
    const groups = new Map();
    for (const skill of allSkills()) {
      if (needle && !skill.toLowerCase().includes(needle)) {
        continue;
      }
      const category = skillCategory(skill) ?? 'other';
      groups.set(category, [...(groups.get(category) ?? []), skill]);
    }
    // Ordered by the dictionary's own category list, so the groups do not
    // reshuffle as the search narrows them.
    return [...SKILL_CATEGORIES, 'other']
      .filter((category) => groups.has(category))
      .map((category) => ({ category, skills: groups.get(category) ?? [] }));
  }, [query]);

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-ink text-sm font-medium">
          Your skills
          <span className="text-muted ml-1.5 font-normal">({mySkills.length})</span>
        </h2>
        <button
          type="button"
          onClick={() => setOpen((wasOpen) => !wasOpen)}
          aria-expanded={open}
          className="text-accent text-xs hover:underline"
        >
          {open ? 'Done' : 'Edit'}
        </button>
      </div>

      {!persisted ? (
        <p className="text-warn mt-1 text-xs">
          This browser will not save the list — it is kept for this visit only.
        </p>
      ) : null}

      {mySkills.length === 0 && !open ? (
        <p className="text-muted mt-1 text-xs">
          None yet — <span className="text-accent">Edit</span> to pick the skills you have, and the
          gaps panel below will fill in.
        </p>
      ) : null}

      {mySkills.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-1">
          {mySkills.map((skill) => (
            <li key={skill}>
              <button
                type="button"
                onClick={() => onToggle(skill)}
                className="bg-accent/15 text-accent hover:bg-falling/15 hover:text-falling rounded px-1.5 py-0.5 text-xs"
              >
                {skill}
                <span aria-hidden="true" className="ml-1">
                  ×
                </span>
                <span className="sr-only">{`Remove ${skill}`}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {open ? (
        <div className="border-line mt-3 space-y-3 border-t pt-3">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a skill"
            aria-label="Find a skill"
            className="border-line bg-surface w-full rounded border px-2 py-1 text-sm"
          />
          {grouped.length === 0 ? (
            <p className="text-muted text-xs">No skill matches “{query}”.</p>
          ) : (
            grouped.map((group) => (
              <fieldset key={group.category}>
                <legend className="text-muted mb-1 text-xs font-medium capitalize">
                  {group.category}
                </legend>
                <ul className="flex flex-wrap gap-1">
                  {group.skills.map((skill) => (
                    <li key={skill}>
                      <button
                        type="button"
                        aria-pressed={mine.has(skill)}
                        onClick={() => onToggle(skill)}
                        className={`rounded border px-1.5 py-0.5 text-xs ${
                          mine.has(skill)
                            ? 'border-accent bg-accent/15 text-accent'
                            : 'border-line text-muted hover:border-accent/50 hover:text-ink'
                        }`}
                      >
                        {skill}
                      </button>
                    </li>
                  ))}
                </ul>
              </fieldset>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

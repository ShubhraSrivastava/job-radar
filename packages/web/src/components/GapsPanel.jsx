// @ts-check

import { formatChange } from '../lib/format.js';
import { findGaps, findStrengths, unaskedSkills } from '../lib/gaps.js';
import { Sparkline } from './Sparkline.jsx';

/**
 * Your skills against the market's.
 *
 * Two lists, not one. "What you are missing" on its own is a demoralising way to
 * read a job market every morning, and it is also only half the information —
 * which of your skills are actually in demand tells you what to lead a CV with.
 *
 * Both are ranked by demand, because an unranked gap list says "learn these 40
 * things" and is therefore useless.
 *
 * @param {object} props - the props
 * @param {import('@job-radar/core').TrendsDocument | null} props.trends - the trends document
 * @param {string[]} props.mySkills - the skills you have
 * @param {(skill: string) => void} [props.onSelectSkill] - called when a skill is clicked
 * @returns {import('react').ReactElement} the panel
 */
export function GapsPanel({ trends, mySkills, onSelectSkill }) {
  if (!trends) {
    return <p className="text-muted text-sm">Trends are unavailable.</p>;
  }

  if (mySkills.length === 0) {
    return (
      <p className="text-muted text-sm">
        Pick your skills above and this panel will show what the market is asking for that you have
        not listed.
      </p>
    );
  }

  const gaps = findGaps(trends, mySkills);
  const strengths = findStrengths(trends, mySkills);
  const unasked = unaskedSkills(trends, mySkills);

  return (
    <div className="space-y-5">
      <section>
        <h3 className="text-ink mb-2 text-sm font-medium">
          Asked for, not on your list
          <span className="text-muted ml-1.5 font-normal">({gaps.length})</span>
        </h3>
        {gaps.length === 0 ? (
          <p className="text-rising text-sm">Nothing in demand is missing from your list.</p>
        ) : (
          <ul className="space-y-1">
            {gaps.map((gap) => (
              <SkillRow key={gap.skill} gap={gap} onSelect={onSelectSkill} tone="falling" />
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="text-ink mb-2 text-sm font-medium">
          Yours, and in demand
          <span className="text-muted ml-1.5 font-normal">({strengths.length})</span>
        </h3>
        {strengths.length === 0 ? (
          <p className="text-muted text-sm">None of your skills appear in the current window.</p>
        ) : (
          <ul className="space-y-1">
            {strengths.map((strength) => (
              <SkillRow
                key={strength.skill}
                gap={strength}
                onSelect={onSelectSkill}
                tone="rising"
              />
            ))}
          </ul>
        )}
      </section>

      {unasked.length > 0 ? (
        <p className="text-muted text-xs">
          Not asked for at all in this window: {unasked.join(', ')}.
        </p>
      ) : null}
    </div>
  );
}

/**
 * One skill, with a bar showing its share of the busiest skill.
 *
 * The bar is a `meter`-like affordance drawn with a div rather than `<meter>`,
 * because `<meter>` cannot be styled consistently across browsers; the number is
 * next to it either way, so the bar is decoration and marked as such.
 *
 * @param {object} props - the props
 * @param {import('../lib/gaps.js').Gap} props.gap - the skill
 * @param {'rising' | 'falling'} props.tone - which colour the bar takes
 * @param {(skill: string) => void} [props.onSelect] - called when clicked
 * @returns {import('react').ReactElement} the row
 */
function SkillRow({ gap, tone, onSelect }) {
  const change = formatChange(gap.change30d);
  const body = (
    <>
      <span className="w-24 shrink-0 truncate text-sm" title={gap.skill}>
        {gap.skill}
      </span>
      <span aria-hidden="true" className="bg-line/50 h-1.5 flex-1 overflow-hidden rounded-full">
        <span
          className={`block h-full rounded-full ${tone === 'rising' ? 'bg-rising' : 'bg-falling'}`}
          style={{ width: `${Math.max(gap.share * 100, 2)}%` }}
        />
      </span>
      {/*
        The bar is "how much", the sparkline is "which way". A skill asked for
        twice a week and falling is a different proposition from one asked for
        twice a week and climbing, and the bar alone cannot tell them apart.
      */}
      <span className={tone === 'rising' ? 'text-rising' : 'text-falling'}>
        <Sparkline series={gap.series} width={52} height={16} label={`${gap.skill} trend`} />
      </span>
      <span className="text-muted w-8 shrink-0 text-right text-xs tabular-nums">{gap.demand}</span>
      <span
        className={`w-12 shrink-0 text-right text-xs tabular-nums ${
          gap.change30d !== null && gap.change30d > 0
            ? 'text-rising'
            : gap.change30d !== null && gap.change30d < 0
              ? 'text-falling'
              : 'text-muted'
        }`}
      >
        {change ?? ''}
      </span>
    </>
  );

  return (
    <li>
      {onSelect ? (
        <button
          type="button"
          onClick={() => onSelect(gap.skill)}
          className="hover:bg-line/30 flex w-full items-center gap-2 rounded px-1 py-0.5 text-left"
        >
          {body}
          <span className="sr-only">{`Filter postings by ${gap.skill}`}</span>
        </button>
      ) : (
        <span className="flex w-full items-center gap-2 px-1 py-0.5">{body}</span>
      )}
    </li>
  );
}

// @ts-check

import { describe, expect, it } from 'vitest';

import { series, trends } from './helpers.test-support.js';
import { hasChangeData, rollingSum, topThisWeek, topTrends } from './trends.js';

describe('rollingSum', () => {
  it('sums a trailing window', () => {
    const rolled = rollingSum(series([1, 1, 1, 1, 1, 1, 1, 0]), 7);
    expect(rolled.map((point) => point.count)).toEqual([7, 6]);
  });

  it('drops the leading partial points instead of drawing them low', () => {
    // A window that is still filling up looks like a rising trend. Six fewer
    // points is better than six wrong ones.
    expect(rollingSum(series([5, 5, 5]), 3)).toHaveLength(1);
    expect(rollingSum(series([5, 5, 5]), 3)[0]?.count).toBe(15);
  });

  it('returns nothing when the series is shorter than the window', () => {
    expect(rollingSum(series([1, 2]), 7)).toEqual([]);
  });

  it('keeps each point on its own date', () => {
    const input = series([1, 2, 3], '2026-12-20');
    expect(rollingSum(input, 1).map((point) => point.date)).toEqual(
      input.map((point) => point.date),
    );
  });

  it('a window of one is the series itself', () => {
    const input = series([3, 1, 4]);
    expect(rollingSum(input, 1)).toEqual(input);
  });

  it('handles an empty series', () => {
    expect(rollingSum([], 7)).toEqual([]);
  });

  it('refuses a window of zero rather than looping oddly', () => {
    expect(() => rollingSum(series([1]), 0)).toThrow(/at least 1/);
  });

  it('slides rather than accumulating', () => {
    // The bug this guards: forgetting to subtract the day leaving the window,
    // which turns a rolling sum into a running total that only ever climbs.
    const rolled = rollingSum(series([10, 0, 0, 0]), 2);
    expect(rolled.map((point) => point.count)).toEqual([10, 0, 0]);
  });
});

describe('topTrends', () => {
  const market = trends([
    { skill: 'React', total: 40 },
    { skill: 'AWS', total: 30 },
    { skill: 'Go', total: 2 },
  ]);

  it('takes the busiest skills', () => {
    expect(topTrends(market, { limit: 2 }).map((skill) => skill.skill)).toEqual(['React', 'AWS']);
  });

  it('always includes a pinned skill, however quiet', () => {
    // Seeing whether what you already know is going out of fashion is half the
    // point of the chart.
    expect(topTrends(market, { limit: 2, pinned: ['Go'] }).map((s) => s.skill)).toContain('Go');
  });

  it('does not duplicate a pinned skill that is also busy', () => {
    const chosen = topTrends(market, { limit: 3, pinned: ['React'] }).map((s) => s.skill);
    expect(chosen).toEqual(['React', 'AWS', 'Go']);
  });

  it('respects the cap even with more pins than slots', () => {
    expect(topTrends(market, { limit: 1, pinned: ['Go', 'AWS'] })).toHaveLength(1);
  });

  it('handles an empty document', () => {
    expect(topTrends(trends([]))).toEqual([]);
  });
});

describe('topThisWeek', () => {
  it('counts only the last seven days, not the whole window', () => {
    // A skill asked for heavily in October and never since should not top a
    // chart labelled "this week".
    const market = trends([
      { skill: 'COBOL', counts: [50, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      { skill: 'React', counts: [0, 0, 0, 1, 1, 1, 1, 1, 1, 1] },
    ]);
    expect(topThisWeek(market).map((bar) => bar.skill)).toEqual(['React']);
  });

  it('leaves out skills with nothing this week', () => {
    const market = trends([{ skill: 'COBOL', counts: [9, 0, 0, 0, 0, 0, 0, 0] }]);
    expect(topThisWeek(market)).toEqual([]);
  });

  it('caps the number of bars', () => {
    const market = trends(
      ['A', 'B', 'C'].map((skill) => ({ skill, counts: [1, 1, 1, 1, 1, 1, 1] })),
    );
    expect(topThisWeek(market, { limit: 2 })).toHaveLength(2);
  });

  it('breaks ties by name so bars do not swap between renders', () => {
    const market = trends([
      { skill: 'Vue', counts: [1] },
      { skill: 'Svelte', counts: [1] },
    ]);
    expect(topThisWeek(market).map((bar) => bar.skill)).toEqual(['Svelte', 'Vue']);
  });

  it('handles a series shorter than the week', () => {
    const market = trends([{ skill: 'React', counts: [3] }]);
    expect(topThisWeek(market)).toEqual([{ skill: 'React', count: 3 }]);
  });
});

describe('hasChangeData', () => {
  it('is false when the window is too short for a comparison', () => {
    expect(hasChangeData(trends([{ skill: 'React', total: 4, change30d: null }]))).toBe(false);
  });

  it('is true once any skill has a comparison', () => {
    expect(hasChangeData(trends([{ skill: 'React', total: 4, change30d: 0.2 }]))).toBe(true);
  });

  it('is false for an empty document', () => {
    expect(hasChangeData(trends([]))).toBe(false);
  });
});

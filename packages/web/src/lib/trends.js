// @ts-check

/**
 * Shaping the trends document for the charts.
 *
 * The document holds a dense daily series per skill: every date in the window,
 * zeros included. That is deliberate on the publisher's side — a sparse series
 * makes a line chart lie by joining across gaps — but a daily line over 90 days
 * for a job market this size is mostly noise, so the chart smooths it.
 */

/**
 * A rolling sum over the series.
 *
 * A 7-day window, not an average: "how many postings asked for React this week"
 * is a number a person can hold, where "3.4 postings per day" is not. The window
 * is trailing, so each point counts the day itself and the six before it, and the
 * first six points are therefore partial — they are dropped rather than drawn
 * low, because a chart that starts at zero and climbs looks like a trend when it
 * is only the window filling up.
 *
 * @param {import('@job-radar/core').SkillTrend['series']} series - the daily counts
 * @param {number} [windowDays] - the window
 * @returns {{ date: string, count: number }[]} the rolling series
 */
export function rollingSum(series, windowDays = 7) {
  if (windowDays < 1) {
    throw new Error('windowDays must be at least 1');
  }

  /** @type {{ date: string, count: number }[]} */
  const out = [];
  let running = 0;

  for (const [index, point] of series.entries()) {
    running += point.count;
    if (index >= windowDays) {
      running -= series[index - windowDays]?.count ?? 0;
    }
    if (index >= windowDays - 1) {
      out.push({ date: point.date, count: running });
    }
  }

  return out;
}

/**
 * The skills worth drawing on the trend chart.
 *
 * Capped, because a line chart with 116 lines is a solid block. Chosen by total
 * demand so the chart shows the market rather than the long tail, and your own
 * skills are always included even when they are quiet — the point of the chart
 * is partly to see whether what you know is going out of fashion.
 *
 * @param {import('@job-radar/core').TrendsDocument} trends - the trends document
 * @param {object} [options] - tuning
 * @param {number} [options.limit] - how many lines at most
 * @param {string[]} [options.pinned] - skills to include whatever their demand
 * @returns {import('@job-radar/core').SkillTrend[]} the series to draw
 */
export function topTrends(trends, { limit = 6, pinned = [] } = {}) {
  const byDemand = [...trends.skills].sort(
    (a, b) => b.total - a.total || a.skill.localeCompare(b.skill),
  );

  const chosen = byDemand.filter((skill) => pinned.includes(skill.skill));
  for (const skill of byDemand) {
    if (chosen.length >= limit) {
      break;
    }
    if (!chosen.includes(skill)) {
      chosen.push(skill);
    }
  }

  return chosen.slice(0, limit);
}

/**
 * The top skills this week, for the bar chart.
 *
 * "This week" is the last seven days of the series rather than the document's
 * `total`, which covers the whole window — a skill asked for 40 times in October
 * and never since should not top a chart labelled this week.
 *
 * @param {import('@job-radar/core').TrendsDocument} trends - the trends document
 * @param {object} [options] - tuning
 * @param {number} [options.limit] - how many bars
 * @param {number} [options.days] - how many days count as "this week"
 * @returns {{ skill: string, count: number }[]} the bars, biggest first
 */
export function topThisWeek(trends, { limit = 12, days = 7 } = {}) {
  return trends.skills
    .map((skill) => ({
      skill: skill.skill,
      count: skill.series.slice(-days).reduce((sum, point) => sum + point.count, 0),
    }))
    .filter((bar) => bar.count > 0)
    .sort((a, b) => b.count - a.count || a.skill.localeCompare(b.skill))
    .slice(0, limit);
}

/**
 * Whether the window holds enough days for a 30-day comparison to mean anything.
 *
 * The publisher sets `change30d` to null when it does not, and the UI needs the
 * same answer to decide whether to show the column at all.
 *
 * @param {import('@job-radar/core').TrendsDocument} trends - the trends document
 * @returns {boolean} whether to show 30-day change
 */
export function hasChangeData(trends) {
  return trends.skills.some((skill) => skill.change30d !== null);
}

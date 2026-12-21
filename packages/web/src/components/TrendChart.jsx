// @ts-check

import { AxisBottom, AxisLeft } from '@visx/axis';
import { curveMonotoneX } from '@visx/curve';
import { GridRows } from '@visx/grid';
import { Group } from '@visx/group';
import { scaleLinear, scaleTime } from '@visx/scale';
import { LinePath } from '@visx/shape';
import { useId } from 'react';

import { shortDate } from '../lib/format.js';
import { rollingSum } from '../lib/trends.js';

/**
 * Skills over time.
 *
 * The y axis is "postings in the last 7 days", not postings per day. A daily
 * count for a market this size is mostly zeros and ones, and a line through it
 * is noise; a trailing weekly sum is a number a person can hold and compare.
 * `rollingSum` drops the first six points rather than drawing them low, so the
 * chart does not open with a false climb.
 *
 * Colour carries the series identity, so it is also written in the legend as
 * text — the chart has to work for someone who cannot tell the lines apart.
 *
 * @param {object} props - the props
 * @param {import('@job-radar/core').SkillTrend[]} props.skills - the series to draw
 * @param {string[]} [props.mySkills] - skills of yours, drawn thicker
 * @param {number} [props.width] - the width in pixels
 * @param {number} [props.height] - the height in pixels
 * @param {number} [props.windowDays] - the rolling window
 * @returns {import('react').ReactElement} the chart
 */
export function TrendChart({ skills, mySkills = [], width = 720, height = 260, windowDays = 7 }) {
  const clipId = useId();
  const mine = new Set(mySkills);

  const lines = skills
    .map((skill) => ({ skill: skill.skill, points: rollingSum(skill.series, windowDays) }))
    .filter((line) => line.points.length > 1);

  if (lines.length === 0) {
    return (
      <p className="text-muted py-12 text-center text-sm">
        Not enough history yet — the chart needs more than {windowDays} days of data.
      </p>
    );
  }

  // bottom 36, not 28: the x axis labels are drawn below `innerHeight`, and at
  // 28 they sat on the edge of the viewBox and ran into the legend under it.
  const margin = { top: 8, right: 12, bottom: 36, left: 36 };
  const innerWidth = Math.max(width - margin.left - margin.right, 10);
  const innerHeight = Math.max(height - margin.top - margin.bottom, 10);

  const dates = lines[0]?.points.map((point) => new Date(`${point.date}T00:00:00Z`)) ?? [];
  const highest = Math.max(...lines.flatMap((line) => line.points.map((point) => point.count)), 1);

  const x = scaleTime({
    domain: [dates[0] ?? new Date(), dates.at(-1) ?? new Date()],
    range: [0, innerWidth],
  });
  // Zero-based, always. A line chart that starts the axis at the minimum
  // exaggerates every wiggle into a trend.
  const y = scaleLinear({ domain: [0, highest], range: [innerHeight, 0], nice: true });

  return (
    <div>
      {/*
        No height attribute: with `width="100%"` the viewBox scales to the
        container, and a fixed height then clips whatever the scaling pushes
        past it — here the x axis labels, which vanished below the card.
        `h-auto` lets the height follow the aspect ratio instead.
      */}
      <svg
        width="100%"
        className="h-auto w-full"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Postings mentioning each skill, over a ${windowDays}-day rolling window: ${lines
          .map((line) => `${line.skill} ends at ${line.points.at(-1)?.count ?? 0}`)
          .join('; ')}`}
      >
        <defs>
          <clipPath id={clipId}>
            <rect width={innerWidth} height={innerHeight} />
          </clipPath>
        </defs>
        <Group left={margin.left} top={margin.top}>
          <GridRows
            scale={y}
            width={innerWidth}
            numTicks={4}
            className="stroke-line"
            strokeDasharray="2,3"
          />
          <g clipPath={`url(#${clipId})`}>
            {lines.map((line, index) => (
              <LinePath
                key={line.skill}
                data={line.points}
                x={(point) => x(new Date(`${point.date}T00:00:00Z`))}
                y={(point) => y(point.count)}
                curve={curveMonotoneX}
                stroke={SERIES_COLORS[index % SERIES_COLORS.length]}
                strokeWidth={mine.has(line.skill) ? 2.75 : 1.5}
                strokeLinecap="round"
                fill="none"
              />
            ))}
          </g>
          <AxisLeft
            scale={y}
            numTicks={4}
            hideAxisLine
            hideTicks
            tickLabelProps={() => ({
              className: 'fill-muted text-[10px] tabular-nums',
              textAnchor: 'end',
              dx: -4,
              dy: '0.33em',
            })}
          />
          <AxisBottom
            top={innerHeight}
            scale={x}
            numTicks={5}
            hideAxisLine
            hideTicks
            tickFormat={(value) => shortDate(new Date(Number(value)).toISOString().slice(0, 10))}
            tickLabelProps={() => ({
              className: 'fill-muted text-[10px]',
              textAnchor: 'middle',
              dy: '0.8em',
            })}
          />
        </Group>
      </svg>

      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        {lines.map((line, index) => (
          <li key={line.skill} className="flex items-center gap-1.5 text-xs">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: SERIES_COLORS[index % SERIES_COLORS.length] }}
            />
            <span className={mine.has(line.skill) ? 'text-ink font-medium' : 'text-muted'}>
              {line.skill}
              {mine.has(line.skill) ? ' (yours)' : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Six colours, distinguishable with the common forms of colour blindness and on
 * both light and dark backgrounds. Fixed hex rather than theme variables because
 * an SVG stroke cannot read a Tailwind colour token, and because the order has to
 * be stable: a series that changes colour between renders is unreadable.
 */
export const SERIES_COLORS = ['#3b82f6', '#f59e0b', '#10b981', '#a855f7', '#ef4444', '#14b8a6'];

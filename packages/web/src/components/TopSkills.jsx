// @ts-check

import { AxisLeft } from '@visx/axis';
import { Group } from '@visx/group';
import { scaleBand, scaleLinear } from '@visx/scale';
import { Bar } from '@visx/shape';

/**
 * What the market asked for this week, as horizontal bars.
 *
 * Horizontal rather than vertical because the labels are skill names: "Kubernetes"
 * rotated forty-five degrees under a vertical bar is the single most common way
 * to make a bar chart unreadable.
 *
 * Bars are sorted by length, which is the only ordering that lets the eye compare
 * them without measuring.
 *
 * @param {object} props - the props
 * @param {{ skill: string, count: number }[]} props.bars - the bars, biggest first
 * @param {string[]} [props.mySkills] - skills of yours, drawn differently
 * @param {number} [props.width] - the width in pixels
 * @param {(skill: string) => void} [props.onSelect] - called when a bar is clicked
 * @returns {import('react').ReactElement} the chart
 */
export function TopSkills({ bars, mySkills = [], width = 720, onSelect }) {
  if (bars.length === 0) {
    return (
      <p className="text-muted py-8 text-center text-sm">
        Nothing has been asked for in the last seven days.
      </p>
    );
  }

  const mine = new Set(mySkills);
  const rowHeight = 28;
  const margin = { top: 4, right: 44, bottom: 4, left: 104 };
  const innerWidth = Math.max(width - margin.left - margin.right, 10);
  const innerHeight = bars.length * rowHeight;

  const y = scaleBand({
    domain: bars.map((bar) => bar.skill),
    range: [0, innerHeight],
    padding: 0.25,
  });
  const x = scaleLinear({
    domain: [0, Math.max(...bars.map((bar) => bar.count), 1)],
    range: [0, innerWidth],
  });

  return (
    <svg
      width="100%"
      className="h-auto w-full"
      viewBox={`0 0 ${width} ${innerHeight + margin.top + margin.bottom}`}
      role="img"
      aria-label={`Top skills this week: ${bars.map((bar) => `${bar.skill} ${bar.count}`).join(', ')}`}
    >
      <Group left={margin.left} top={margin.top}>
        {bars.map((bar) => {
          const barY = y(bar.skill) ?? 0;
          const barWidth = Math.max(x(bar.count), 1);
          return (
            <Group key={bar.skill}>
              <Bar
                x={0}
                y={barY}
                width={barWidth}
                height={y.bandwidth()}
                rx={3}
                className={mine.has(bar.skill) ? 'fill-rising' : 'fill-accent'}
                // A bar is a filter control, not just a picture: clicking
                // "Kubernetes" should show the Kubernetes jobs.
                onClick={onSelect ? () => onSelect(bar.skill) : undefined}
                cursor={onSelect ? 'pointer' : undefined}
              />
              <text
                x={barWidth + 6}
                y={barY + y.bandwidth() / 2}
                dominantBaseline="middle"
                className="fill-muted text-[11px] tabular-nums"
              >
                {bar.count}
              </text>
            </Group>
          );
        })}
        <AxisLeft
          scale={y}
          hideAxisLine
          hideTicks
          tickLabelProps={() => ({
            className: 'fill-ink text-[12px]',
            textAnchor: 'end',
            dx: -8,
            dy: '0.33em',
          })}
        />
      </Group>
    </svg>
  );
}

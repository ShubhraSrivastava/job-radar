// @ts-check

import { curveMonotoneX } from '@visx/curve';
import { scaleLinear } from '@visx/scale';
import { LinePath } from '@visx/shape';

/**
 * A skill's recent shape, small enough to sit in a table cell.
 *
 * No axes, no tooltip, no legend. A sparkline answers "up, down or flat" at a
 * glance and nothing else; adding detail to it just makes a bad chart.
 *
 * @param {object} props - the props
 * @param {{ date: string, count: number }[]} props.series - the daily counts
 * @param {number} [props.width] - the width in pixels
 * @param {number} [props.height] - the height in pixels
 * @param {string} [props.label] - what the line is, for screen readers
 * @returns {import('react').ReactElement | null} the sparkline
 */
export function Sparkline({ series, width = 96, height = 24, label = 'trend' }) {
  if (series.length < 2) {
    // One point is not a line. Rendering it as a dot would imply a trend from a
    // single day's data.
    return null;
  }

  const counts = series.map((point) => point.count);
  const highest = Math.max(...counts);

  const x = scaleLinear({ domain: [0, series.length - 1], range: [1, width - 1] });
  // Always anchored at zero, never at the minimum. A sparkline scaled to its own
  // range makes a flat series of 4,4,5 look like a surge.
  const y = scaleLinear({ domain: [0, Math.max(highest, 1)], range: [height - 2, 2] });

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${label}: ${counts.join(', ')}`}
      className="overflow-visible"
    >
      <LinePath
        data={series}
        x={(_point, index) => x(index)}
        y={(point) => y(point.count)}
        curve={curveMonotoneX}
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

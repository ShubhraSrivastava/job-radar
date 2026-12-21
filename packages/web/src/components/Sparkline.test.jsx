// @ts-check

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { series } from '../lib/helpers.test-support.js';
import { Sparkline } from './Sparkline.jsx';

describe('Sparkline', () => {
  it('draws a path for a series', () => {
    const { container } = render(<Sparkline series={series([1, 3, 2, 5])} />);
    expect(container.querySelector('path')).not.toBeNull();
  });

  it('describes itself for a screen reader, since the shape is the content', () => {
    render(<Sparkline series={series([1, 3, 2])} label="React trend" />);
    expect(screen.getByRole('img', { name: 'React trend: 1, 3, 2' })).toBeInTheDocument();
  });

  it('draws nothing for a single point, which is not a line', () => {
    // Rendering a dot would imply a trend from one day of data.
    const { container } = render(<Sparkline series={series([4])} />);
    expect(container.querySelector('svg')).toBeNull();
  });

  it('draws nothing for an empty series', () => {
    const { container } = render(<Sparkline series={[]} />);
    expect(container.querySelector('svg')).toBeNull();
  });

  it('survives an all-zero series without dividing by zero', () => {
    const { container } = render(<Sparkline series={series([0, 0, 0])} />);
    const d = container.querySelector('path')?.getAttribute('d') ?? '';
    expect(d).not.toContain('NaN');
  });

  it('keeps a flat series flat rather than scaling it to fill the box', () => {
    // Anchored at zero, always: a sparkline scaled to its own range makes
    // 4, 4, 5 look like a surge.
    const flat = render(<Sparkline series={series([4, 4, 4])} />);
    const d = flat.container.querySelector('path')?.getAttribute('d') ?? '';
    const ys = [...d.matchAll(/[-\d.]+,([-\d.]+)/g)].map((match) => Number(match[1]));
    expect(new Set(ys.map((y) => y.toFixed(2))).size).toBe(1);
  });
});

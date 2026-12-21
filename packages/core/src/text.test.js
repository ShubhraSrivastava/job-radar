// @ts-check

import { describe, expect, it } from 'vitest';

import { normalizeForMatching, tidy, truncate } from './text.js';

describe('normalizeForMatching', () => {
  it('lowercases and collapses whitespace', () => {
    expect(normalizeForMatching('  React   AND\n\tNode.js  ')).toBe('react and node.js');
  });

  it('folds typographic punctuation to ASCII', () => {
    expect(normalizeForMatching('don\u2019t \u2014 \u201Cremote\u201D')).toBe('don\'t - "remote"');
  });

  it('folds non-breaking and exotic spaces', () => {
    expect(normalizeForMatching('node\u00A0js\u2009and\u3000react')).toBe('node js and react');
  });

  it('normalises full-width characters via NFKC', () => {
    expect(normalizeForMatching('\uFF32\uFF45\uFF41\uFF43\uFF54')).toBe('react');
  });

  it('returns an empty string for whitespace-only input', () => {
    expect(normalizeForMatching('   \n  ')).toBe('');
  });
});

describe('truncate', () => {
  it('leaves text shorter than the limit untouched', () => {
    expect(truncate('short', 20)).toBe('short');
  });

  it('leaves text exactly at the limit untouched', () => {
    expect(truncate('12345', 5)).toBe('12345');
  });

  it('never exceeds the limit', () => {
    const result = truncate('a '.repeat(500), 40);
    expect(result.length).toBeLessThanOrEqual(40);
  });

  it('cuts at a word boundary when one is near the end', () => {
    expect(truncate('the quick brown fox jumps over', 20)).toBe('the quick brown fox\u2026');
  });

  it('cuts mid-token when the only boundary is far from the end', () => {
    const result = truncate(`a ${'b'.repeat(100)}`, 20);
    expect(result).toBe(`a ${'b'.repeat(17)}\u2026`);
    expect(result).toHaveLength(20);
  });

  it('returns an empty string for a non-positive limit', () => {
    expect(truncate('anything', 0)).toBe('');
    expect(truncate('anything', -5)).toBe('');
  });

  it('degrades to the ellipsis alone when the limit leaves no room', () => {
    expect(truncate('anything', 1)).toBe('\u2026');
  });
});

describe('tidy', () => {
  it('collapses whitespace without lowercasing', () => {
    expect(tidy('  Bengaluru,   Karnataka \n')).toBe('Bengaluru, Karnataka');
  });

  it('preserves case so display values survive', () => {
    expect(tidy('ACME Pvt Ltd')).toBe('ACME Pvt Ltd');
  });
});

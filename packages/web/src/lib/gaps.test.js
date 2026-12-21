// @ts-check

import { describe, expect, it } from 'vitest';

import { findGaps, findStrengths, rankSkills, unaskedSkills } from './gaps.js';
import { trends } from './helpers.test-support.js';

const market = trends([
  { skill: 'React', total: 40 },
  { skill: 'AWS', total: 30 },
  { skill: 'Kubernetes', total: 20 },
  { skill: 'Go', total: 5 },
  { skill: 'Rust', total: 1 },
  { skill: 'COBOL', total: 0 },
]);

describe('rankSkills', () => {
  it('ranks by demand, busiest first', () => {
    expect(rankSkills(market, []).map((entry) => entry.skill)).toEqual([
      'React',
      'AWS',
      'Kubernetes',
      'Go',
      'Rust',
      'COBOL',
    ]);
  });

  it('marks which are yours', () => {
    const ranked = rankSkills(market, ['React']);
    expect(ranked.find((entry) => entry.skill === 'React')?.mine).toBe(true);
    expect(ranked.find((entry) => entry.skill === 'AWS')?.mine).toBe(false);
  });

  it('expresses share against the busiest skill', () => {
    const ranked = rankSkills(market, []);
    expect(ranked[0]?.share).toBe(1);
    expect(ranked[1]?.share).toBeCloseTo(0.75);
  });

  it('survives a document where nothing has been asked for', () => {
    // A fresh install, before the first ingest. Dividing by the busiest skill
    // would be a division by zero.
    const empty = trends([{ skill: 'React', total: 0 }]);
    expect(rankSkills(empty, [])[0]?.share).toBe(0);
  });

  it('survives a document with no skills at all', () => {
    expect(rankSkills(trends([]), [])).toEqual([]);
  });

  it('breaks ties by name, so the order is stable between renders', () => {
    const tied = trends([
      { skill: 'Vue', total: 7 },
      { skill: 'Svelte', total: 7 },
    ]);
    expect(rankSkills(tied, []).map((entry) => entry.skill)).toEqual(['Svelte', 'Vue']);
  });

  it('gives every skill a category', () => {
    expect(rankSkills(market, [])[0]?.category).toBeTruthy();
  });
});

describe('findGaps', () => {
  it('returns what is wanted and not yours', () => {
    expect(findGaps(market, ['React']).map((entry) => entry.skill)).toEqual([
      'AWS',
      'Kubernetes',
      'Go',
    ]);
  });

  it('ignores skills barely asked for', () => {
    // Rust at 1 posting is noise, not a gap worth acting on.
    expect(findGaps(market, []).map((entry) => entry.skill)).not.toContain('Rust');
    expect(findGaps(market, [], { minDemand: 1 }).map((entry) => entry.skill)).toContain('Rust');
  });

  it('never returns a skill nobody asked for', () => {
    expect(findGaps(market, [], { minDemand: 0 }).map((entry) => entry.skill)).not.toContain(
      'COBOL',
    );
  });

  it('caps the list', () => {
    expect(findGaps(market, [], { limit: 2 })).toHaveLength(2);
  });

  it('returns nothing when you have everything', () => {
    expect(findGaps(market, ['React', 'AWS', 'Kubernetes', 'Go', 'Rust'])).toEqual([]);
  });
});

describe('findStrengths', () => {
  it('returns your skills that are in demand, biggest first', () => {
    expect(findStrengths(market, ['AWS', 'React']).map((entry) => entry.skill)).toEqual([
      'React',
      'AWS',
    ]);
  });

  it('leaves out your skills nobody is asking for', () => {
    expect(findStrengths(market, ['COBOL'])).toEqual([]);
  });
});

describe('unaskedSkills', () => {
  it('names your skills with no demand in the window', () => {
    expect(unaskedSkills(market, ['React', 'COBOL'])).toEqual(['COBOL']);
  });

  it('counts a skill absent from the document, not just one at zero', () => {
    expect(unaskedSkills(market, ['Fortran'])).toEqual(['Fortran']);
  });

  it('is empty when every skill of yours is wanted', () => {
    expect(unaskedSkills(market, ['React', 'AWS'])).toEqual([]);
  });
});

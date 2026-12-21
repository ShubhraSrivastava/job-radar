// @ts-check

import { describe, expect, it } from 'vitest';

import {
  EMPTY_FILTERS,
  activeFilterCount,
  filterOptions,
  filterPostings,
  matchesText,
} from './filters.js';
import { posting } from './helpers.test-support.js';

/**
 * @param {Partial<import('./filters.js').Filters>} [overrides] - fields to set
 * @returns {import('./filters.js').Filters} the filters
 */
function filters(overrides = {}) {
  return {
    ...EMPTY_FILTERS,
    skills: [],
    cities: [],
    sources: [],
    seniorities: [],
    companies: [],
    ...overrides,
  };
}

describe('matchesText', () => {
  const subject = posting({ title: 'Senior React Engineer', company: 'Swiggy', city: 'Bengaluru' });

  it('matches nothing in particular when the box is empty', () => {
    expect(matchesText(subject, '')).toBe(true);
    expect(matchesText(subject, '   ')).toBe(true);
  });

  it('needs every word, not just one', () => {
    // "react bangalore" should find a React job in Bangalore. A plain substring
    // search finds nothing, because those words are never adjacent.
    expect(matchesText(subject, 'react bengaluru')).toBe(true);
    expect(matchesText(subject, 'react mumbai')).toBe(false);
  });

  it('ignores case and searches across fields', () => {
    expect(matchesText(subject, 'SWIGGY senior')).toBe(true);
  });

  it('searches the description too', () => {
    expect(matchesText(posting({ description: 'Kubernetes experience' }), 'kubernetes')).toBe(true);
  });
});

describe('filterPostings', () => {
  const react = posting({ id: 'greenhouse:1', skills: ['React', 'AWS'], city: 'Bengaluru' });
  const node = posting({
    id: 'greenhouse:2',
    skills: ['Node.js'],
    city: 'Pune',
    source: 'adzuna',
    seniority: 'mid',
    remote: true,
    company: 'Zerodha',
  });
  const all = [react, node];

  it('returns everything when nothing is set', () => {
    expect(filterPostings(all, filters())).toEqual(all);
  });

  it('requires every chosen skill, not any of them', () => {
    // The asymmetry that makes a skills radar useful: React AND AWS is a real
    // question, React OR AWS is barely a filter.
    expect(filterPostings(all, filters({ skills: ['React', 'AWS'] }))).toEqual([react]);
    expect(filterPostings(all, filters({ skills: ['React', 'Node.js'] }))).toEqual([]);
  });

  it('accepts any chosen city', () => {
    expect(filterPostings(all, filters({ cities: ['Bengaluru', 'Pune'] }))).toEqual(all);
    expect(filterPostings(all, filters({ cities: ['Pune'] }))).toEqual([node]);
  });

  it('filters by source, seniority and company', () => {
    expect(filterPostings(all, filters({ sources: ['adzuna'] }))).toEqual([node]);
    expect(filterPostings(all, filters({ seniorities: ['mid'] }))).toEqual([node]);
    expect(filterPostings(all, filters({ companies: ['Zerodha'] }))).toEqual([node]);
  });

  it('keeps only remote postings when asked', () => {
    expect(filterPostings(all, filters({ remoteOnly: true }))).toEqual([node]);
  });

  it('drops a posting with no city when a city is chosen', () => {
    const noCity = posting({ id: 'greenhouse:3', city: null });
    expect(filterPostings([noCity], filters({ cities: ['Bengaluru'] }))).toEqual([]);
  });

  it('drops a posting with no seniority when a level is chosen', () => {
    const unknown = posting({ id: 'greenhouse:4', seniority: undefined });
    expect(filterPostings([unknown], filters({ seniorities: ['senior'] }))).toEqual([]);
  });

  it('hides ignored postings by default', () => {
    const saved = new Map([
      [
        'greenhouse:1',
        {
          postingId: 'greenhouse:1',
          status: /** @type {const} */ ('ignored'),
          note: null,
          updatedAt: '2026-12-20T10:00:00.000Z',
        },
      ],
    ]);
    expect(filterPostings(all, filters(), saved)).toEqual([node]);
  });

  it('shows ignored postings when asked to', () => {
    const saved = new Map([
      [
        'greenhouse:1',
        {
          postingId: 'greenhouse:1',
          status: /** @type {const} */ ('ignored'),
          note: null,
          updatedAt: '2026-12-20T10:00:00.000Z',
        },
      ],
    ]);
    expect(filterPostings(all, filters({ hideIgnored: false }), saved)).toEqual(all);
  });

  it('does not hide saved or applied postings', () => {
    const saved = new Map([
      [
        'greenhouse:1',
        {
          postingId: 'greenhouse:1',
          status: /** @type {const} */ ('applied'),
          note: null,
          updatedAt: '2026-12-20T10:00:00.000Z',
        },
      ],
    ]);
    expect(filterPostings(all, filters(), saved)).toEqual(all);
  });

  it('combines filters rather than choosing between them', () => {
    expect(filterPostings(all, filters({ remoteOnly: true, skills: ['React'] }))).toEqual([]);
  });
});

describe('activeFilterCount', () => {
  it('is zero on an untouched dashboard', () => {
    // hideIgnored is on by default, so counting it would show "1 filter" before
    // the user has touched anything.
    expect(activeFilterCount(filters())).toBe(0);
  });

  it('counts each chosen value, not each field', () => {
    expect(activeFilterCount(filters({ skills: ['React', 'AWS'], cities: ['Pune'] }))).toBe(3);
  });

  it('ignores whitespace-only text', () => {
    expect(activeFilterCount(filters({ text: '   ' }))).toBe(0);
    expect(activeFilterCount(filters({ text: 'react' }))).toBe(1);
  });
});

describe('filterOptions', () => {
  it('offers only values the data actually holds', () => {
    const options = filterOptions([posting({ city: 'Pune', source: 'adzuna' })]);
    expect(options.cities).toEqual(['Pune']);
    expect(options.sources).toEqual(['adzuna']);
  });

  it('orders skills by how many postings want them', () => {
    const options = filterOptions([
      posting({ id: 'greenhouse:1', skills: ['React', 'AWS'] }),
      posting({ id: 'greenhouse:2', skills: ['React'] }),
      posting({ id: 'greenhouse:3', skills: ['React', 'AWS'] }),
    ]);
    expect(options.skills).toEqual(['React', 'AWS']);
  });

  it('orders seniority as a scale, not alphabetically', () => {
    const options = filterOptions([
      posting({ id: 'greenhouse:1', seniority: 'staff' }),
      posting({ id: 'greenhouse:2', seniority: 'junior' }),
      posting({ id: 'greenhouse:3', seniority: 'senior' }),
    ]);
    expect(options.seniorities).toEqual(['junior', 'senior', 'staff']);
  });

  it('skips a posting with no city or seniority rather than offering null', () => {
    const options = filterOptions([posting({ city: null, seniority: undefined })]);
    expect(options.cities).toEqual([]);
    expect(options.seniorities).toEqual([]);
  });

  it('handles an empty document', () => {
    expect(filterOptions([])).toEqual({
      skills: [],
      cities: [],
      sources: [],
      seniorities: [],
      companies: [],
    });
  });
});

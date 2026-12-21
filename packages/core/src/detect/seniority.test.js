// @ts-check

import { describe, expect, it } from 'vitest';

import { SENIORITY_LEVELS, detectSeniority, yearsOfExperience } from './seniority.js';

describe('detectSeniority: from the title', () => {
  it.each([
    ['Senior Software Engineer', 'senior'],
    ['Sr. Fullstack Developer', 'senior'],
    ['Sr Backend Engineer', 'senior'],
    ['SDE II', 'senior'],
    ['SDE III', 'senior'],
    ['Staff Engineer', 'staff'],
    ['Staff Software Engineer, Platform', 'staff'],
    ['Principal Engineer', 'staff'],
    ['Distinguished Engineer', 'staff'],
    ['Solutions Architect', 'staff'],
    ['Tech Lead', 'staff'],
    ['Technical Lead - Frontend', 'staff'],
    ['Engineering Lead', 'staff'],
    ['Lead Engineer', 'staff'],
    ['Lead Software Developer', 'staff'],
    ['Junior Developer', 'junior'],
    ['Jr. Frontend Engineer', 'junior'],
    ['Graduate Software Engineer', 'junior'],
    ['Engineering Intern', 'junior'],
    ['Entry-level Developer', 'junior'],
    ['Mid-level Engineer', 'mid'],
    ['Intermediate Developer', 'mid'],
    ['SDE I', 'mid'],
    ['Software Engineer', 'unknown'],
    ['Fullstack Developer', 'unknown'],
  ])('%s -> %s', (title, expected) => {
    expect(detectSeniority({ title })).toBe(expected);
  });

  it('prefers the more senior reading when a title carries two signals', () => {
    expect(detectSeniority({ title: 'Senior Staff Engineer' })).toBe('staff');
    expect(detectSeniority({ title: 'Staff Engineer (Senior)' })).toBe('staff');
  });

  it('does not read "lead" as seniority in a non-engineering title', () => {
    expect(detectSeniority({ title: 'Lead Generation Specialist' })).toBe('unknown');
    expect(detectSeniority({ title: 'Lead Qualification Analyst' })).toBe('unknown');
  });

  it('does not read seniority out of a longer word', () => {
    expect(detectSeniority({ title: 'Seniority Researcher' })).toBe('unknown');
    expect(detectSeniority({ title: 'Internal Tools Engineer' })).toBe('unknown');
  });

  it('is case- and spacing-insensitive', () => {
    expect(detectSeniority({ title: '  SENIOR   engineer ' })).toBe('senior');
  });
});

describe('detectSeniority: falling back to years of experience', () => {
  it.each([
    ['Must have 1 year of experience.', 'junior'],
    ['0-2 years of experience.', 'junior'],
    ['3-5 years of experience required.', 'mid'],
    ['4+ yrs experience.', 'mid'],
    ['5+ years of experience.', 'senior'],
    ['8-12 years building systems.', 'senior'],
  ])('%s -> %s', (description, expected) => {
    expect(detectSeniority({ title: 'Software Engineer', description })).toBe(expected);
  });

  it('takes the highest bar when several are stated', () => {
    expect(
      detectSeniority({
        title: 'Software Engineer',
        description: '8+ years overall, including 2+ years with React.',
      }),
    ).toBe('senior');
  });

  it('never infers staff from tenure alone', () => {
    expect(detectSeniority({ title: 'Software Engineer', description: '15+ years.' })).toBe(
      'senior',
    );
  });

  it('lets an explicit title outrank the description', () => {
    expect(
      detectSeniority({ title: 'Junior Developer', description: '10+ years of experience.' }),
    ).toBe('junior');
  });

  it('returns unknown when neither title nor description says anything', () => {
    expect(detectSeniority({ title: 'Software Engineer', description: 'Great team.' })).toBe(
      'unknown',
    );
  });

  it.each([
    ['a missing title', { title: null }],
    ['an empty title', { title: '' }],
    ['no fields at all', {}],
    ['a null description', { title: 'Engineer', description: null }],
  ])('returns unknown for %s', (_label, input) => {
    expect(detectSeniority(input)).toBe('unknown');
  });

  it('only returns documented levels', () => {
    expect(SENIORITY_LEVELS).toContain(detectSeniority({ title: 'Anything at all' }));
  });
});

describe('yearsOfExperience', () => {
  it.each([
    ['5+ years', 5],
    ['3-5 years', 3],
    ['3 to 5 years', 3],
    ['2 yrs', 2],
    ['1 year', 1],
    ['10+ years of experience', 10],
  ])('reads %s as %i', (text, expected) => {
    expect(yearsOfExperience(text)).toBe(expected);
  });

  it('returns null when no figure is stated', () => {
    expect(yearsOfExperience('experience with react')).toBeNull();
  });

  it('ignores implausible figures', () => {
    expect(yearsOfExperience('2000 years of heritage')).toBeNull();
  });

  it('does not read a number that is not about years', () => {
    expect(yearsOfExperience('a team of 30 engineers')).toBeNull();
  });
});

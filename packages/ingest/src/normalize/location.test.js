// @ts-check

import { describe, expect, it } from 'vitest';

import { cityFromLocation, isIndianLocation } from './location.js';

describe('cityFromLocation', () => {
  it('returns null for nothing', () => {
    expect(cityFromLocation(null)).toBeNull();
    expect(cityFromLocation(undefined)).toBeNull();
    expect(cityFromLocation('   ')).toBeNull();
  });

  it.each([
    ['Bengaluru, India', 'Bengaluru'],
    ['Bangalore', 'Bengaluru'],
    ['bangalore, karnataka, india', 'Bengaluru'],
    ['Pune, Maharashtra', 'Pune'],
    ['Hyderabad, Telangana', 'Hyderabad'],
    ['Chennai', 'Chennai'],
    ['Mumbai, Maharashtra, India', 'Mumbai'],
  ])('maps %s to %s', (input, expected) => {
    expect(cityFromLocation(input)).toBe(expected);
  });

  it('treats the whole National Capital Region as one market', () => {
    for (const name of ['Gurgaon', 'Gurugram', 'Noida', 'New Delhi', 'Faridabad, Haryana']) {
      expect(cityFromLocation(name), name).toBe('Delhi NCR');
    }
  });

  it('folds historical names onto current ones', () => {
    expect(cityFromLocation('Bombay')).toBe('Mumbai');
    expect(cityFromLocation('Calcutta, West Bengal')).toBe('Kolkata');
    expect(cityFromLocation('Madras')).toBe('Chennai');
  });

  it('picks the first recognised city from a multi-location string', () => {
    expect(cityFromLocation('San Francisco, CA \u2022 Bengaluru, India')).toBe('Bengaluru');
    expect(cityFromLocation('Pune | Hyderabad')).toBe('Pune');
  });

  it('skips a leading way-of-working word to reach the real place', () => {
    expect(cityFromLocation('Remote \u2022 Pune, India')).toBe('Pune');
    expect(cityFromLocation('Hybrid / Bengaluru')).toBe('Bengaluru');
  });

  it('returns null when only a way of working is given', () => {
    for (const name of ['Remote', 'Remote India', 'Work From Home', 'Multiple Locations']) {
      expect(cityFromLocation(name), name).toBeNull();
    }
  });

  it('returns null rather than guessing at an unknown city', () => {
    expect(cityFromLocation('Reykjavik, Iceland')).toBeNull();
    expect(cityFromLocation('India')).toBeNull();
  });

  it('does not mistake a country tail for a city', () => {
    expect(cityFromLocation('Austin, Texas, United States')).toBeNull();
  });
});

describe('isIndianLocation', () => {
  it('accepts a recognised Indian city', () => {
    expect(isIndianLocation('Bengaluru, India')).toBe(true);
    expect(isIndianLocation('Gurugram')).toBe(true);
  });

  it('accepts an explicit mention of the country even without a known city', () => {
    expect(isIndianLocation('Remote, India')).toBe(true);
    expect(isIndianLocation('Nagpur, India')).toBe(true);
  });

  it('rejects locations elsewhere', () => {
    expect(isIndianLocation('San Francisco, CA')).toBe(false);
    expect(isIndianLocation('Munich, Germany')).toBe(false);
    expect(isIndianLocation('Remote')).toBe(false);
  });

  it('rejects a non-string', () => {
    expect(isIndianLocation(null)).toBe(false);
    expect(isIndianLocation(undefined)).toBe(false);
  });

  it('does not match Indiana', () => {
    expect(isIndianLocation('Indianapolis, Indiana')).toBe(false);
  });
});

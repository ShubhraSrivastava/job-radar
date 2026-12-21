// @ts-check

import { describe, expect, it } from 'vitest';

import { ADAPTERS, adapterFor } from './index.js';

describe('the adapter registry', () => {
  it('has one entry per source in config/sources.json', () => {
    expect(Object.keys(ADAPTERS).sort()).toEqual(['adzuna', 'greenhouse', 'lever']);
  });

  it('returns a function for a known source', () => {
    for (const source of Object.keys(ADAPTERS)) {
      expect(typeof adapterFor(source), source).toBe('function');
    }
  });

  it('every adapter takes a config and a deps object', () => {
    // The worker calls them identically, so a signature that drifts would only
    // show up in production.
    for (const [source, adapter] of Object.entries(ADAPTERS)) {
      expect(adapter.length, source).toBe(2);
    }
  });

  it('fails loudly for an unregistered source rather than silently fetching nothing', () => {
    expect(() => adapterFor('linkedin')).toThrow('no adapter for source "linkedin"');
  });

  it('does not resolve inherited object properties as adapters', () => {
    expect(() => adapterFor('toString')).toThrow(/no adapter/);
    expect(() => adapterFor('constructor')).toThrow(/no adapter/);
  });
});

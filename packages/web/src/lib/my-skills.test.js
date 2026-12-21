// @ts-check

import { allSkills } from '@job-radar/core';
import { describe, expect, it } from 'vitest';

import { memoryStorage } from './helpers.test-support.js';
import { STORAGE_KEY, readMySkills, toggleSkill, writeMySkills } from './my-skills.js';

describe('readMySkills', () => {
  it('is empty when nothing is stored', () => {
    expect(readMySkills(memoryStorage())).toEqual([]);
  });

  it('reads what was written', () => {
    const storage = memoryStorage();
    writeMySkills(['React', 'AWS'], storage);
    expect(readMySkills(storage)).toEqual(expect.arrayContaining(['React', 'AWS']));
  });

  it('drops a skill the dictionary does not know', () => {
    // The dictionary is the vocabulary postings are matched against, so an
    // unknown skill could never match demand and would sit in the gaps panel
    // forever looking like a bug.
    const storage = memoryStorage();
    storage.setItem(STORAGE_KEY, JSON.stringify(['React', 'Underwater Basket Weaving']));
    expect(readMySkills(storage)).toEqual(['React']);
  });

  it('survives corrupted JSON', () => {
    const storage = memoryStorage();
    storage.setItem(STORAGE_KEY, '{not json');
    expect(readMySkills(storage)).toEqual([]);
  });

  it('survives a stored value that is not an array', () => {
    const storage = memoryStorage();
    storage.setItem(STORAGE_KEY, '"React"');
    expect(readMySkills(storage)).toEqual([]);
  });

  it('survives storage that throws on read', () => {
    const throwing = {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem: () => {},
      removeItem: () => {},
    };
    expect(readMySkills(throwing)).toEqual([]);
  });

  it('removes duplicates', () => {
    const storage = memoryStorage();
    storage.setItem(STORAGE_KEY, JSON.stringify(['React', 'React']));
    expect(readMySkills(storage)).toEqual(['React']);
  });

  it('returns skills in dictionary order whatever order they were stored in', () => {
    // So the chips do not reshuffle when one is added.
    const storage = memoryStorage();
    const [first, second] = allSkills();
    storage.setItem(STORAGE_KEY, JSON.stringify([second, first]));
    expect(readMySkills(storage)).toEqual([first, second]);
  });
});

describe('writeMySkills', () => {
  it('reports success', () => {
    expect(writeMySkills(['React'], memoryStorage())).toBe(true);
  });

  it('reports failure instead of throwing when storage refuses', () => {
    // Safari in private mode, or cookies blocked. The list still works for this
    // session; it just will not persist, and the caller can say so.
    expect(writeMySkills(['React'], memoryStorage({ readonly: true }))).toBe(false);
  });

  it('refuses to store a skill outside the dictionary', () => {
    const storage = memoryStorage();
    writeMySkills(['React', 'Telepathy'], storage);
    expect(JSON.parse(String(storage.getItem(STORAGE_KEY)))).toEqual(['React']);
  });
});

describe('toggleSkill', () => {
  it('adds a skill that is not there', () => {
    expect(toggleSkill([], 'React')).toEqual(['React']);
  });

  it('removes a skill that is', () => {
    expect(toggleSkill(['React'], 'React')).toEqual([]);
  });

  it('keeps dictionary order when adding', () => {
    const [first, second] = /** @type {[string, string]} */ (allSkills());
    expect(toggleSkill([second], first)).toEqual([first, second]);
  });

  it('does not mutate the list it was given', () => {
    const before = ['React'];
    toggleSkill(before, 'AWS');
    expect(before).toEqual(['React']);
  });
});

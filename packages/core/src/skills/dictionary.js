// @ts-check

import { z } from 'zod';

import skillsData from './skills.json' with { type: 'json' };

/**
 * The skills dictionary: canonical skill names, their aliases, and the guard
 * rules that keep ambiguous aliases from firing on ordinary English.
 */

/** Categories a skill can belong to. */
export const SKILL_CATEGORIES = /** @type {const} */ ([
  'language',
  'frontend',
  'backend',
  'cloud',
  'data',
  'devops',
  'ai',
  'practice',
]);

/**
 * A guard for an alias that is also an ordinary English word ("go", "rest",
 * "express"). The alias only counts as a skill when the surrounding words say
 * it is one.
 *
 * A match is accepted when it is followed by one of `requiredAfter` or preceded
 * by one of `requiredBefore`, within a small window, and is not followed by one
 * of `deniedAfter`. The denial wins over the requirement, so "experience in
 * go-to-market" is rejected even though "in" precedes it.
 */
const guardedAliasSchema = z.strictObject({
  alias: z.string().min(1),
  requiredAfter: z.array(z.string().min(1)).default([]),
  requiredBefore: z.array(z.string().min(1)).default([]),
  deniedAfter: z.array(z.string().min(1)).default([]),
});

const skillEntrySchema = z.strictObject({
  canonical: z.string().min(1),
  category: z.enum(SKILL_CATEGORIES),
  aliases: z.array(z.string().min(1)).min(1),
  guarded: z.array(guardedAliasSchema).optional(),
});

/** Schema for `skills.json` as a whole. */
export const skillsDictionarySchema = z.strictObject({
  version: z.int().positive(),
  skills: z.array(skillEntrySchema).min(1),
});

/** @typedef {z.infer<typeof skillsDictionarySchema>} SkillsDictionary */
/** @typedef {z.infer<typeof skillEntrySchema>} SkillEntry */
/** @typedef {z.infer<typeof guardedAliasSchema>} GuardedAlias */

/**
 * Escape a string for literal use inside a regular expression.
 *
 * @param {string} value - raw string
 * @returns {string} the string with regex metacharacters escaped
 */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Build the regex source for one alias, including its boundaries.
 *
 * `\b` is useless here: it is defined in terms of word characters, so it fails
 * at both ends of "c++", at the start of ".net" and in the middle of "ci/cd".
 * These explicit lookarounds encode the boundary we actually want:
 *
 * - Left: not preceded by a letter, digit, `+` or `#`, so "mysql" does not
 *   yield "sql" and "example.net" does not yield ".net". An alias that starts
 *   with punctuation only forbids letters and digits, so "(.NET" still matches.
 * - Right: not followed by a letter, `+` or `#`, so "java" does not match
 *   inside "javascript" and "vite" not inside "vitest" — while digits are
 *   allowed, so "C++17" and "Java8" still match.
 *
 * Spaces in an alias match any run of spaces, hyphens or underscores, so
 * "spring boot" also matches "spring-boot".
 *
 * @param {string} alias - a lowercase alias
 * @returns {string} regex source matching that alias with correct boundaries
 */
export function aliasPattern(alias) {
  const startsWithWordChar = /^[a-z0-9]/.test(alias);
  const endsWithWordChar = /[a-z0-9]$/.test(alias);

  const left = startsWithWordChar ? '(?<![a-z0-9+#])' : '(?<![a-z0-9])';
  const right = endsWithWordChar ? '(?![a-z+#])' : '(?![+#])';

  const body = escapeRegExp(alias).replace(/ /g, '[\\s_-]+');

  return `${left}(?:${body})${right}`;
}

/**
 * Normalise a matched span back to its dictionary key, so "Spring-Boot" and
 * "spring  boot" both look up "spring boot".
 *
 * @param {string} matched - the text a pattern matched
 * @returns {string} the lookup key for that text
 */
export function aliasKey(matched) {
  return matched
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .trim();
}

/**
 * A dictionary compiled into the form the extractor needs.
 *
 * @typedef {object} CompiledDictionary
 * @property {SkillsDictionary} dictionary - the validated source dictionary
 * @property {Map<string, string>} aliasToCanonical - alias key -> canonical name
 * @property {Map<string, string>} canonicalToCategory - canonical name -> category
 * @property {RegExp} plainPattern - matches every unguarded alias, longest first
 * @property {ReadonlyArray<{ canonical: string, guard: GuardedAlias, pattern: RegExp }>} guards
 *   - one entry per guarded alias, with its own compiled pattern
 */

/**
 * Validate and compile a skills dictionary.
 *
 * Aliases are sorted longest-first so the alternation prefers "node.js" over
 * "node" and "javascript" over "java". Compilation happens once per dictionary
 * and the result is reused for every posting.
 *
 * @param {unknown} source - dictionary data, normally the parsed `skills.json`
 * @returns {CompiledDictionary} the compiled dictionary
 * @throws {Error} if the dictionary is malformed or defines a duplicate alias
 */
export function compileDictionary(source) {
  const dictionary = skillsDictionarySchema.parse(source);

  /** @type {Map<string, string>} */
  const aliasToCanonical = new Map();
  /** @type {Map<string, string>} */
  const canonicalToCategory = new Map();
  /** @type {string[]} */
  const plainAliases = [];
  /** @type {Array<{ canonical: string, guard: GuardedAlias, pattern: RegExp }>} */
  const guards = [];

  for (const entry of dictionary.skills) {
    if (canonicalToCategory.has(entry.canonical)) {
      throw new Error(`skills.json: duplicate canonical skill "${entry.canonical}"`);
    }
    canonicalToCategory.set(entry.canonical, entry.category);

    for (const alias of entry.aliases) {
      const key = aliasKey(alias);
      const existing = aliasToCanonical.get(key);
      if (existing !== undefined && existing !== entry.canonical) {
        throw new Error(
          `skills.json: alias "${alias}" maps to both "${existing}" and "${entry.canonical}"`,
        );
      }
      aliasToCanonical.set(key, entry.canonical);
      plainAliases.push(key);
    }

    for (const guard of entry.guarded ?? []) {
      const key = aliasKey(guard.alias);
      if (aliasToCanonical.has(key)) {
        throw new Error(`skills.json: guarded alias "${guard.alias}" is also a plain alias`);
      }
      aliasToCanonical.set(key, entry.canonical);
      guards.push({
        canonical: entry.canonical,
        guard,
        pattern: new RegExp(aliasPattern(key), 'g'),
      });
    }
  }

  // Longest first: regex alternation takes the first branch that matches, so
  // without this "node" would win over "node.js" at the same position.
  const ordered = [...plainAliases].sort((a, b) => b.length - a.length || a.localeCompare(b));
  const plainPattern = new RegExp(ordered.map(aliasPattern).join('|'), 'g');

  return { dictionary, aliasToCanonical, canonicalToCategory, plainPattern, guards };
}

/** The project's dictionary, validated and compiled once at module load. */
export const defaultDictionary = compileDictionary(skillsData);

/**
 * Every canonical skill name in the default dictionary, sorted.
 *
 * @returns {string[]} canonical skill names
 */
export function allSkills() {
  return [...defaultDictionary.canonicalToCategory.keys()].sort((a, b) => a.localeCompare(b));
}

/**
 * The category a canonical skill belongs to.
 *
 * @param {string} canonical - canonical skill name
 * @returns {string | undefined} its category, or undefined if unknown
 */
export function skillCategory(canonical) {
  return defaultDictionary.canonicalToCategory.get(canonical);
}

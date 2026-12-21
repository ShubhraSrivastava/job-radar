// @ts-check

import { normalizeForMatching } from '../text.js';
import { aliasKey, defaultDictionary } from './dictionary.js';

/**
 * How many words on each side of a match the guard rules may look at.
 * Four is enough for two-word phrases like "knowledge of" plus a little slack.
 */
const GUARD_WINDOW_WORDS = 4;

/**
 * Split a window of text into comparable word tokens.
 *
 * Punctuation is a separator rather than part of a token, so the window after
 * "go" in "go-to-market" tokenises to ["to", "market"] and a guard phrase of
 * "to market" can reject it. `+`, `#` and `.` stay inside tokens so that
 * "node.js", ".net" and "c++" survive as single tokens — but a trailing dot is
 * stripped, because a sentence-ending "beyond." must still match the phrase
 * "above and beyond".
 *
 * @param {string} text - a span of already-normalised text
 * @returns {string[]} word tokens
 */
function tokenize(text) {
  return text
    .split(/[^a-z0-9+#.]+/)
    .map((token) => token.replace(/\.+$/, ''))
    .filter((token) => token.length > 0);
}

/**
 * The words just before `index`, stopping at the end of the previous sentence.
 *
 * A guard window must not read across a full stop. "…with Express. Express
 * yourself freely" would otherwise let the second sentence's "yourself" veto
 * the first sentence's genuine mention of the framework.
 *
 * The split only fires on punctuation followed by whitespace or end of text, so
 * the dot inside "node.js" is not mistaken for a sentence ending.
 *
 * @param {string} text - the full normalised text
 * @param {number} index - index where the alias matched
 * @returns {string[]} tokens of the current sentence before the match, in order
 */
function wordsBefore(text, index) {
  const sentences = text.slice(0, index).split(/[.!?;:|\u2022](?=\s|$)/);
  const current = sentences[sentences.length - 1] ?? '';
  return tokenize(current).slice(-GUARD_WINDOW_WORDS);
}

/**
 * The words just after a match, stopping at the end of its sentence.
 *
 * @param {string} text - the full normalised text
 * @param {number} end - index just past the matched span
 * @returns {string[]} tokens of the current sentence after the match, in order
 */
function wordsAfter(text, end) {
  const [current = ''] = text.slice(end).split(/[.!?;:|\u2022](?=\s|$)/);
  return tokenize(current).slice(0, GUARD_WINDOW_WORDS);
}

/**
 * Whether `tokens` contains any of `phrases` as a run of consecutive tokens.
 *
 * @param {string[]} tokens - tokens from a guard window
 * @param {string[]} phrases - space-separated phrases to look for
 * @returns {boolean} true when at least one phrase is present
 */
function containsPhrase(tokens, phrases) {
  for (const phrase of phrases) {
    const parts = tokenize(phrase);
    if (parts.length === 0) {
      continue;
    }
    for (let start = 0; start + parts.length <= tokens.length; start += 1) {
      let matched = true;
      for (let offset = 0; offset < parts.length; offset += 1) {
        if (tokens[start + offset] !== parts[offset]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Decide whether one occurrence of a guarded alias is really the skill.
 *
 * The rule is: reject when the words just after the match say it is ordinary
 * English; otherwise accept when the words just after say it is a skill, or the
 * words just before do. Denial wins, so "experience in go-to-market" is
 * rejected even though "in" precedes it.
 *
 * A guard that lists no requirements at all is a denial-only guard: the alias
 * is normally the skill, and only the listed phrases rule it out. "Lambda"
 * works that way — in a job posting it means AWS Lambda unless it is followed
 * by "expression" or "calculus".
 *
 * @param {import('./dictionary.js').GuardedAlias} guard - the guard rules
 * @param {string} text - the full normalised text
 * @param {number} index - index where the alias matched
 * @param {number} length - length of the matched span
 * @returns {boolean} true when the occurrence counts as the skill
 */
function guardAccepts(guard, text, index, length) {
  const before = wordsBefore(text, index);
  const after = wordsAfter(text, index + length);

  if (containsPhrase(after, guard.deniedAfter)) {
    return false;
  }

  if (guard.requiredAfter.length === 0 && guard.requiredBefore.length === 0) {
    return true;
  }

  return containsPhrase(after, guard.requiredAfter) || containsPhrase(before, guard.requiredBefore);
}

/**
 * Extract the canonical skills mentioned in a block of text.
 *
 * Matching is case-insensitive and boundary-aware: "java" is not found inside
 * "javascript", "sql" is not found inside "mysql", and ".net" is not found
 * inside "example.net" — while "C++17", "Java8", "ci/cd", "C#" and "Node.js"
 * all match. Aliases that are also ordinary English words ("go", "rest",
 * "express", "swift", "node", "agents") only count when their surrounding
 * words support it.
 *
 * @param {string | null | undefined} text - text to scan, typically title plus description
 * @param {object} [options] - options
 * @param {import('./dictionary.js').CompiledDictionary} [options.dictionary]
 *   - dictionary to match against; defaults to the project's own
 * @returns {string[]} canonical skill names, sorted and deduplicated
 */
export function extractSkills(text, options = {}) {
  if (typeof text !== 'string' || text.trim() === '') {
    return [];
  }

  const compiled = options.dictionary ?? defaultDictionary;
  const haystack = normalizeForMatching(text);

  /** @type {Set<string>} */
  const found = new Set();

  compiled.plainPattern.lastIndex = 0;
  for (const match of haystack.matchAll(compiled.plainPattern)) {
    const canonical = compiled.aliasToCanonical.get(aliasKey(match[0]));
    if (canonical !== undefined) {
      found.add(canonical);
    }
  }

  for (const { canonical, guard, pattern } of compiled.guards) {
    if (found.has(canonical)) {
      // An unguarded alias for the same skill already matched, so there is
      // nothing a guarded occurrence could add.
      continue;
    }
    pattern.lastIndex = 0;
    for (const match of haystack.matchAll(pattern)) {
      if (match.index === undefined) {
        continue;
      }
      if (guardAccepts(guard, haystack, match.index, match[0].length)) {
        found.add(canonical);
        break;
      }
    }
  }

  return [...found].sort((a, b) => a.localeCompare(b));
}

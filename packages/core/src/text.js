// @ts-check

/**
 * Text helpers shared by the extractors and the publisher.
 */

/**
 * Normalise text for matching: lowercase, fold typographic punctuation to ASCII
 * and collapse all whitespace to single spaces.
 *
 * Job descriptions arrive as HTML-derived text full of non-breaking spaces,
 * curly quotes and en dashes. Folding them here means every downstream matcher
 * can assume plain ASCII punctuation and single spaces, so a term written
 * "Node.js  /  React" matches the same as "node.js / react".
 *
 * @param {string} text - raw text
 * @returns {string} normalised text, safe to run matchers against
 */
export function normalizeForMatching(text) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Truncate text to at most `maxLength` characters, cutting at a word boundary
 * where one is available near the end and appending an ellipsis.
 *
 * Used to hold descriptions to the 4000-character limit in DynamoDB and the
 * ~600-character limit in `postings.json`.
 *
 * @param {string} text - text to truncate
 * @param {number} maxLength - maximum length of the result, including the ellipsis
 * @returns {string} text no longer than `maxLength`
 */
export function truncate(text, maxLength) {
  if (maxLength <= 0) {
    return '';
  }
  if (text.length <= maxLength) {
    return text;
  }

  const ellipsis = '\u2026';
  const budget = maxLength - ellipsis.length;
  if (budget <= 0) {
    return ellipsis.slice(0, maxLength);
  }

  const cut = text.slice(0, budget);
  const lastSpace = cut.lastIndexOf(' ');
  // Only honour the word boundary if it is near the end; otherwise a long
  // unbroken token would shrink the result dramatically.
  const body = lastSpace > budget * 0.8 ? cut.slice(0, lastSpace) : cut;

  return `${body.trimEnd()}${ellipsis}`;
}

/**
 * Collapse whitespace without lowercasing, for values that are displayed as-is
 * (titles, company names, locations).
 *
 * @param {string} text - raw text
 * @returns {string} text with runs of whitespace collapsed and ends trimmed
 */
export function tidy(text) {
  return text
    .normalize('NFKC')
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

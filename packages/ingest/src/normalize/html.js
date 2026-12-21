// @ts-check

/** Named entities worth handling without pulling in a dependency. */
const NAMED_ENTITIES = /** @type {Record<string, string>} */ ({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  rsquo: '\u2019',
  lsquo: '\u2018',
  rdquo: '\u201D',
  ldquo: '\u201C',
  bull: '\u2022',
  middot: '\u00B7',
  deg: '\u00B0',
  eacute: '\u00E9',
  trade: '\u2122',
  reg: '\u00AE',
  copy: '\u00A9',
});

/** How many unescape passes to allow. */
const MAX_UNESCAPE_PASSES = 3;

/**
 * Decode HTML entities, one pass.
 *
 * @param {string} text - text containing entities
 * @returns {string} the text with entities decoded
 */
function decodeEntitiesOnce(text) {
  return text.replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]*);/gi, (whole, body) => {
    const token = String(body);
    if (token.startsWith('#')) {
      const isHex = token[1] === 'x' || token[1] === 'X';
      const code = Number.parseInt(isHex ? token.slice(2) : token.slice(1), isHex ? 16 : 10);
      if (!Number.isFinite(code) || code < 1 || code > 0x10ffff) {
        return whole;
      }
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    const named = NAMED_ENTITIES[token.toLowerCase()];
    return named ?? whole;
  });
}

/**
 * Decode HTML entities until the text stops changing.
 *
 * Greenhouse's `content` field arrives escaped, and escaped again inside that:
 * one pass over a real board turns `&lt;div class=&quot;...` into
 * `<div class="...` but leaves further entities behind. Rather than guess at a
 * fixed number of passes, repeat until it settles — bounded, so a string
 * crafted to keep producing entities cannot loop forever.
 *
 * @param {string} text - text containing entities
 * @returns {string} the fully decoded text
 */
export function decodeEntities(text) {
  let current = text;
  for (let pass = 0; pass < MAX_UNESCAPE_PASSES; pass += 1) {
    const next = decodeEntitiesOnce(current);
    if (next === current) {
      return current;
    }
    current = next;
  }
  return current;
}

/**
 * Turn a job description's HTML into readable plain text.
 *
 * The goal is text the skills extractor can read, not a faithful rendering:
 * block-level tags become newlines so that list items and paragraphs do not run
 * into each other and invent phrases like "AWSNode.js" that match nothing, or
 * worse, match the wrong thing.
 *
 * @param {string | null | undefined} html - the source HTML, possibly escaped
 * @returns {string} plain text, with paragraphs separated by blank lines
 */
export function htmlToText(html) {
  if (typeof html !== 'string' || html.trim() === '') {
    return '';
  }

  const decoded = decodeEntities(html);

  return decoded
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer)\s*>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00A0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// @ts-check

/**
 * Version of the data contracts this package defines: the normalized posting
 * shape and the `postings.json` / `trends.json` / `meta.json` documents.
 *
 * Bump this when a change to one of those shapes is not backwards compatible.
 * The publisher stamps it into every document it writes and the frontend checks
 * it, so a dashboard served from a stale cache refuses to render data it does
 * not understand instead of silently showing wrong numbers.
 *
 * @type {number}
 */
export const DATA_CONTRACT_VERSION = 1;

/**
 * Whether this build can read a data document produced under `version`.
 *
 * Older documents are readable, newer ones are not: a document from the future
 * may contain fields this build would drop or misinterpret.
 *
 * @param {unknown} version - the `contractVersion` field of a data document
 * @returns {boolean} true when the document is safe for this build to read
 */
export function canReadContract(version) {
  return (
    typeof version === 'number' &&
    Number.isInteger(version) &&
    version >= 1 &&
    version <= DATA_CONTRACT_VERSION
  );
}

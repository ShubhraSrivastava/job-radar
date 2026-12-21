// @ts-check

import { normalizeForMatching } from '../text.js';

/** Says a posting is explicitly not remote, whatever else it mentions. */
const NEGATED_REMOTE =
  /(?<![a-z])(?:not|no)\s+(?:a\s+|an\s+)?(?:fully\s+|100%\s+|completely\s+)?remote(?![a-z])|(?<![a-z])remote\s+work\s+is\s+not(?![a-z])|(?<![a-z])this\s+is\s+not\s+a\s+remote(?![a-z])/;

/** Says a posting requires attendance: hybrid counts as not remote. */
const ONSITE =
  /(?<![a-z])(?:on[\s-]?site|in[\s-]?office|work\s+from\s+office|wfo|hybrid|in[\s-]person)(?![a-z])|(?<![a-z])\d\s*days?\s*(?:a\s*week\s*)?(?:from|in)\s*(?:the\s*)?office(?![a-z])/;

/** Says a posting is remote. */
const REMOTE =
  /(?<![a-z])(?:remote|telecommute|teleworking)(?![a-z])|(?<![a-z])work\s+from\s+(?:home|anywhere)(?![a-z])|(?<![a-z])wfh(?![a-z])|(?<![a-z])remote[\s-]first(?![a-z])|(?<![a-z])distributed\s+team(?![a-z])|(?<![a-z])anywhere\s+in\s+india(?![a-z])/;

/** How a posting expects the work to happen. */
export const WORK_MODES = /** @type {const} */ (['remote', 'hybrid', 'onsite', 'unknown']);

/** @typedef {(typeof WORK_MODES)[number]} WorkMode */

/** Says a posting is hybrid specifically, rather than simply requiring attendance. */
const HYBRID =
  /(?<![a-z])hybrid(?![a-z])|(?<![a-z])\d\s*days?\s*(?:a\s*week\s*)?(?:from|in)\s*(?:the\s*)?office(?![a-z])/;

/**
 * Detect how a posting expects the work to happen.
 *
 * Lever states this outright in `workplaceType`, so its adapter passes the
 * answer straight through rather than calling this. Adzuna and Greenhouse say
 * nothing structured, so for those it is read out of the text.
 *
 * Resolution order, which matters when a posting contradicts itself (and many
 * do, because remote boilerplate outlives the policy):
 *
 * 1. An explicit denial ("this is not a remote role") means onsite.
 * 2. The location and title are trusted next: "Remote, India" is remote even if
 *    the body carries a paragraph about the Bengaluru office.
 * 3. Hybrid wording anywhere beats general attendance wording.
 * 4. Attendance requirements anywhere mean onsite.
 * 5. Only then does the description's remote language count.
 *
 * @param {object} input - posting fields
 * @param {string | null | undefined} [input.title] - job title
 * @param {string | null | undefined} [input.location] - location string from the source
 * @param {string | null | undefined} [input.description] - job description
 * @returns {WorkMode} the detected work mode
 */
export function detectWorkMode({ title, location, description }) {
  const normalize = (/** @type {string | null | undefined} */ value) =>
    typeof value === 'string' ? normalizeForMatching(value) : '';

  const titleText = normalize(title);
  const locationText = normalize(location);
  const descriptionText = normalize(description);
  const everything = [titleText, locationText, descriptionText].filter(Boolean).join(' . ');

  if (everything === '') {
    return 'unknown';
  }
  if (NEGATED_REMOTE.test(everything)) {
    return 'onsite';
  }

  const headline = [titleText, locationText].filter(Boolean).join(' . ');
  if (headline !== '' && REMOTE.test(headline) && !ONSITE.test(headline)) {
    return 'remote';
  }

  if (HYBRID.test(everything)) {
    return 'hybrid';
  }
  if (ONSITE.test(everything)) {
    return 'onsite';
  }
  if (REMOTE.test(everything)) {
    return 'remote';
  }
  return 'unknown';
}

/**
 * Flatten a work mode to the boolean the dashboard's "remote only" filter uses.
 *
 * Hybrid reports false: the filter exists to find roles with no office
 * requirement, and hybrid has one. Nothing is lost, because the three-way
 * answer is kept alongside it on the posting as `workMode`.
 *
 * @param {WorkMode} mode - the detected work mode
 * @returns {boolean | null} true when remote, false when attendance is
 *   required, null when the posting does not say
 */
export function remoteFromWorkMode(mode) {
  if (mode === 'remote') {
    return true;
  }
  if (mode === 'unknown') {
    return null;
  }
  return false;
}

/**
 * Detect whether a posting is remote.
 *
 * Resolution order, which matters when a posting contradicts itself (and many
 * do, because remote boilerplate outlives the policy):
 *
 * 1. An explicit denial ("this is not a remote role") wins outright.
 * 2. The location and title are trusted next: "Remote, India" is remote even if
 *    the body carries a paragraph about the Bengaluru office.
 * 3. Attendance requirements anywhere make it not remote.
 * 4. Only then does the description's remote language count.
 *
 * Hybrid is reported as **not** remote: the dashboard's "remote only" filter
 * exists to find roles with no office requirement, and hybrid has one. That
 * does lose the distinction between hybrid and fully on-site — a richer
 * `workMode: 'remote' | 'hybrid' | 'onsite'` field would keep it, and is the
 * obvious extension if the three-way answer turns out to matter.
 *
 * @param {object} input - posting fields
 * @param {string | null | undefined} [input.title] - job title
 * @param {string | null | undefined} [input.location] - location string from the source
 * @param {string | null | undefined} [input.description] - job description
 * @returns {boolean | null} true when remote, false when attendance is required,
 *   null when the posting does not say
 */
export function detectRemote(input) {
  return remoteFromWorkMode(detectWorkMode(input));
}

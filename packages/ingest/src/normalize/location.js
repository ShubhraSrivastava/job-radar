// @ts-check

import { tidy } from '@job-radar/core';

/**
 * Canonical city names, and the spellings that mean them.
 *
 * Indian cities are the point of this map: Bengaluru and Bangalore are one
 * place, and the National Capital Region is one job market spread over several
 * municipal names, so a dashboard that lists Gurgaon and Gurugram as separate
 * cities would split the same market in two. Non-Indian entries are only the
 * ones our configured boards actually return.
 */
const CITY_ALIASES = /** @type {Record<string, string>} */ ({
  bengaluru: 'Bengaluru',
  bangalore: 'Bengaluru',
  blr: 'Bengaluru',
  pune: 'Pune',
  hyderabad: 'Hyderabad',
  secunderabad: 'Hyderabad',
  chennai: 'Chennai',
  madras: 'Chennai',
  mumbai: 'Mumbai',
  bombay: 'Mumbai',
  'navi mumbai': 'Mumbai',
  thane: 'Mumbai',
  'new delhi': 'Delhi NCR',
  delhi: 'Delhi NCR',
  'delhi ncr': 'Delhi NCR',
  ncr: 'Delhi NCR',
  gurgaon: 'Delhi NCR',
  gurugram: 'Delhi NCR',
  noida: 'Delhi NCR',
  'greater noida': 'Delhi NCR',
  faridabad: 'Delhi NCR',
  ghaziabad: 'Delhi NCR',
  kolkata: 'Kolkata',
  calcutta: 'Kolkata',
  ahmedabad: 'Ahmedabad',
  jaipur: 'Jaipur',
  kochi: 'Kochi',
  cochin: 'Kochi',
  coimbatore: 'Coimbatore',
  indore: 'Indore',
  chandigarh: 'Chandigarh',
  trivandrum: 'Thiruvananthapuram',
  thiruvananthapuram: 'Thiruvananthapuram',
});

/** Words that describe a way of working rather than a place. */
const NON_PLACES = new Set([
  'remote',
  'remote india',
  'india remote',
  'work from home',
  'wfh',
  'anywhere',
  'hybrid',
  'onsite',
  'on site',
  'multiple locations',
  'various',
  'flexible',
]);

/** Separators a source may use between several locations in one string. */
const SEGMENT_SPLIT = /\s*(?:\u2022|\||;|\/|\bor\b|,?\s+and\s+)\s*/i;

/**
 * Strip the country and region tail off one location segment.
 *
 * @param {string} segment - a single location, e.g. "Bengaluru, Karnataka, India"
 * @returns {string} the leading place name
 */
function headOf(segment) {
  const [head = ''] = segment.split(',');
  return tidy(head);
}

/**
 * The canonical city a location string refers to, if we recognise one.
 *
 * Returns `null` rather than guessing. A wrong city is worse than no city: the
 * dashboard filters on it, so a mislabelled posting disappears from the city it
 * belongs to and pollutes one it does not.
 *
 * @param {string | null | undefined} location - the source's location text
 * @returns {string | null} the canonical city, or null when unrecognised
 */
export function cityFromLocation(location) {
  if (typeof location !== 'string' || location.trim() === '') {
    return null;
  }

  for (const segment of location.split(SEGMENT_SPLIT)) {
    const whole = tidy(segment).toLowerCase();
    if (whole === '' || NON_PLACES.has(whole)) {
      continue;
    }
    const direct = CITY_ALIASES[whole];
    if (direct) {
      return direct;
    }
    const head = headOf(segment).toLowerCase();
    const byHead = CITY_ALIASES[head];
    if (byHead) {
      return byHead;
    }
  }

  return null;
}

/**
 * Whether a location names somewhere in India.
 *
 * Used to narrow global boards — Databricks posts 744 jobs, of which 48 are in
 * India — without making a second request per posting. A recognised Indian city
 * counts, as does an explicit mention of the country.
 *
 * @param {string | null | undefined} location - the source's location text
 * @returns {boolean} true when the posting is in India
 */
export function isIndianLocation(location) {
  if (typeof location !== 'string') {
    return false;
  }
  if (cityFromLocation(location) !== null) {
    return true;
  }
  return /\b(?:india|bharat)\b/i.test(location);
}

// @ts-check

/**
 * Public surface of `@job-radar/core`: the schemas, the skills dictionary and
 * the extractors shared by the ingest Lambdas and the dashboard.
 */

export { DATA_CONTRACT_VERSION, canReadContract } from './version.js';

export { normalizeForMatching, tidy, truncate } from './text.js';
export { dateKeyRange, expiresAfterDays, toDateKey } from './date.js';

export {
  MAX_DESCRIPTION_LENGTH,
  MAX_PUBLISHED_DESCRIPTION_LENGTH,
  instantSchema,
  postingId,
  postingSchema,
  publishedPostingSchema,
  salarySchema,
  sourceSlugSchema,
} from './schemas/posting.js';

export {
  SAVED_STATUSES,
  SOURCE_STATUSES,
  dateKeySchema,
  metaDocumentSchema,
  parseDocument,
  postingsDocumentSchema,
  savedStateSchema,
  skillTrendSchema,
  sourceStatusSchema,
  trendPointSchema,
  trendsDocumentSchema,
} from './schemas/documents.js';

export {
  SKILL_CATEGORIES,
  allSkills,
  compileDictionary,
  defaultDictionary,
  skillCategory,
  skillsDictionarySchema,
} from './skills/dictionary.js';
export { extractSkills } from './skills/extract-skills.js';

export { SENIORITY_LEVELS, detectSeniority, yearsOfExperience } from './detect/seniority.js';
export { detectRemote } from './detect/remote.js';
export { SALARY_PERIODS, normalizeSalary, parseSalaryText } from './detect/salary.js';

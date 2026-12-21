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
  postingIdSchema,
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
export { WORK_MODES, detectRemote, detectWorkMode, remoteFromWorkMode } from './detect/remote.js';
export { SALARY_PERIODS, normalizeSalary, parseSalaryText } from './detect/salary.js';

/**
 * Type-only re-exports.
 *
 * A JSDoc `@typedef` in a module is part of that module's exported types, so
 * declaring them here lets consumers write `import('@job-radar/core').Posting`
 * instead of reaching past the package's `exports` map into `src/`.
 */

/** @typedef {import('./schemas/posting.js').Posting} Posting */
/** @typedef {import('./schemas/posting.js').PublishedPosting} PublishedPosting */
/** @typedef {import('./schemas/posting.js').Salary} Salary */
/** @typedef {import('./detect/remote.js').WorkMode} WorkMode */
/** @typedef {import('./detect/seniority.js').Seniority} Seniority */
/** @typedef {import('./skills/dictionary.js').CompiledDictionary} CompiledDictionary */
/** @typedef {import('./skills/dictionary.js').SkillsDictionary} SkillsDictionary */
/** @typedef {import('./schemas/documents.js').PostingsDocument} PostingsDocument */
/** @typedef {import('./schemas/documents.js').TrendsDocument} TrendsDocument */
/** @typedef {import('./schemas/documents.js').MetaDocument} MetaDocument */
/** @typedef {import('./schemas/documents.js').SourceStatus} SourceStatus */
/** @typedef {import('./schemas/documents.js').SkillTrend} SkillTrend */
/** @typedef {import('./schemas/documents.js').TrendPoint} TrendPoint */
/** @typedef {import('./schemas/documents.js').SavedState} SavedState */

// @ts-check

/**
 * Builders for the published documents, so each test states only what it is
 * about. Real shapes, validated by the same schemas the app uses.
 */

/**
 * A published posting.
 *
 * `source` and `externalId` are derived from `id` unless given, because the
 * schema enforces that `id` equals `<source>:<externalId>` and a builder that
 * lets them drift produces fixtures that fail validation in confusing ways —
 * overriding only `id` once gave "id must equal ${source}:${externalId}" from a
 * component test, which reads as a component bug and is not one.
 *
 * @param {Partial<import('@job-radar/core').PublishedPosting>} [overrides] - fields to set
 * @returns {import('@job-radar/core').PublishedPosting} a posting
 */
export function posting(overrides = {}) {
  const id = overrides.id ?? 'greenhouse:1';
  const [source, externalId] = splitId(id);

  return {
    id,
    source,
    externalId,
    title: 'Senior Frontend Engineer',
    company: 'Databricks',
    location: 'Bengaluru, Karnataka',
    city: 'Bengaluru',
    remote: false,
    workMode: 'onsite',
    seniority: 'senior',
    salary: null,
    description: 'React and TypeScript on a product team.',
    descriptionTruncatedBySource: false,
    skills: ['React', 'TypeScript'],
    url: 'https://example.com/jobs/1',
    postedAt: '2026-12-18T00:00:00.000Z',
    fetchedAt: '2026-12-20T10:00:00.000Z',
    expiresAt: 1_805_641_377,
    ...overrides,
  };
}

/**
 * @param {string} id - a posting id, `<source>:<externalId>`
 * @returns {[string, string]} its two halves
 */
function splitId(id) {
  const at = id.indexOf(':');
  return at === -1 ? [id, id] : [id.slice(0, at), id.slice(at + 1)];
}

/**
 * A dense daily series ending on the given date.
 *
 * @param {number[]} counts - one count per day, oldest first
 * @param {string} [endDate] - the last date, `YYYY-MM-DD`
 * @returns {{ date: string, count: number }[]} the series
 */
export function series(counts, endDate = '2026-12-20') {
  const end = new Date(`${endDate}T00:00:00Z`);
  return counts.map((count, index) => {
    const day = new Date(end);
    day.setUTCDate(end.getUTCDate() - (counts.length - 1 - index));
    return { date: /** @type {string} */ (day.toISOString().slice(0, 10)), count };
  });
}

/**
 * @param {{ skill: string, total?: number, change30d?: number | null, counts?: number[] }[]} skills - the skills
 * @returns {import('@job-radar/core').TrendsDocument} a trends document
 */
export function trends(skills) {
  return {
    contractVersion: 1,
    generatedAt: '2026-12-20T10:00:00.000Z',
    windowDays: 90,
    skills: skills.map((entry) => ({
      skill: entry.skill,
      total: entry.total ?? (entry.counts ?? []).reduce((sum, n) => sum + n, 0),
      change30d: entry.change30d ?? null,
      series: series(entry.counts ?? [0]),
    })),
  };
}

/** An in-memory Storage, including one that refuses to write. */
export function memoryStorage({ readonly = false } = {}) {
  /** @type {Map<string, string>} */
  const items = new Map();
  return {
    items,
    getItem: (/** @type {string} */ key) => items.get(key) ?? null,
    setItem: (/** @type {string} */ key, /** @type {string} */ value) => {
      if (readonly) {
        throw new DOMException('quota exceeded', 'QuotaExceededError');
      }
      items.set(key, value);
    },
    removeItem: (/** @type {string} */ key) => {
      items.delete(key);
    },
  };
}

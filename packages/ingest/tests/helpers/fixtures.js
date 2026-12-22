// @ts-check

import { readFileSync } from 'node:fs';

/**
 * Read a recorded fixture.
 *
 * Fixtures are read from disk rather than inlined so that a response recorded
 * from a live API stays byte-for-byte what the API sent. `greenhouse-jobs.json`
 * and `lever-postings.json` are real recorded responses; the Adzuna files are
 * derived from Adzuna's published OpenAPI schema and say so in their own
 * `__fixture_note` field, because the API needs credentials this project does
 * not hold yet.
 *
 * @param {string} name - the file name inside `tests/fixtures`
 * @returns {unknown} the parsed JSON
 */
export function loadFixture(name) {
  const url = new URL(`../fixtures/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

/**
 * A `fetchJson` stand-in that answers from a queue and records its calls.
 *
 * Adapters take `fetchJson` as a dependency precisely so tests can do this: no
 * network, no `vi.mock`, and the URLs the adapter built are available for
 * assertion afterwards.
 *
 * @param {unknown[]} responses - one entry per expected request, in order
 * @returns {((url: string) => Promise<unknown>) & { calls: string[] }} the stub
 */
export function stubFetchJson(responses) {
  const queue = [...responses];
  /** @type {string[]} */
  const calls = [];

  /**
   * @param {string} url - the requested URL
   * @returns {Promise<unknown>} the next queued response
   */
  const stub = async (url) => {
    calls.push(url);
    if (queue.length === 0) {
      throw new Error(`stubFetchJson: unexpected request to ${url}`);
    }
    const next = queue.shift();
    if (next instanceof Error) {
      throw next;
    }
    return next;
  };

  return Object.assign(stub, { calls });
}

/** A fixed instant, so `fetchedAt` and `expiresAt` are deterministic. */
export const FIXED_NOW = new Date('2026-12-20T10:00:00.000Z');

/** A logger that swallows output and records it. */
export function recordingLogger() {
  /** @type {string[]} */
  const warnings = [];
  /** @type {unknown[]} */
  const events = [];
  return {
    warnings,
    // The raw values as well as their string form: an adapter may log a plain
    // string or a structured event, and `String({})` throws away the latter.
    events,
    /** @param {...unknown} args - the message */
    warn(...args) {
      warnings.push(args.map(String).join(' '));
      events.push(...args);
    },
  };
}

/**
 * A document-client stand-in that records the commands it is sent.
 *
 * Use this when the test is about *what was asked of DynamoDB* — that a write
 * carries its condition, that an update uses ADD rather than a read-modify-write.
 * Use `createMemoryTable` instead when the test is about what ends up stored.
 *
 * @param {unknown[]} [responses] - one reply per command, in order; an Error is thrown
 * @returns {{ send: (command: any) => Promise<any>, commands: any[], inputs: Record<string, any>[] }} the stub
 */
export function recordingClient(responses = []) {
  const queue = [...responses];
  /** @type {any[]} */
  const commands = [];

  return {
    commands,
    get inputs() {
      return commands.map((command) => command.input);
    },
    async send(command) {
      commands.push(command);
      const next = queue.length > 0 ? queue.shift() : {};
      if (next instanceof Error) {
        throw next;
      }
      return next;
    },
  };
}

/**
 * The error DynamoDB throws when a conditional write is refused.
 *
 * @returns {Error} the error, with the name the SDK sets
 */
export function conditionalCheckFailed() {
  const error = new Error('The conditional request failed');
  error.name = 'ConditionalCheckFailedException';
  return error;
}

/**
 * A normalized posting, for tests that need one but do not care what is in it.
 *
 * @param {Partial<import('@job-radar/core').Posting>} [overrides] - fields to replace
 * @returns {import('@job-radar/core').Posting} the posting
 */
export function samplePosting(overrides = {}) {
  const source = overrides.source ?? 'greenhouse';
  const externalId = overrides.externalId ?? 'twilio-1';

  return {
    source,
    externalId,
    title: 'Senior Software Engineer',
    company: 'Twilio',
    location: 'Bengaluru, India',
    city: 'Bengaluru',
    remote: false,
    workMode: 'onsite',
    seniority: 'senior',
    salary: null,
    description: 'Node.js and AWS.',
    descriptionTruncatedBySource: false,
    skills: ['Node.js', 'AWS'],
    url: 'https://boards.greenhouse.io/twilio/jobs/1',
    postedAt: '2026-12-18T11:42:03.000Z',
    fetchedAt: '2026-12-20T10:00:00.000Z',
    expiresAt: 1_774_000_000,
    ...overrides,
    // Last, and derived: the schema refuses a posting whose id disagrees with
    // its parts, so a test that overrides the source must not have to remember.
    id: `${source}:${externalId}`,
  };
}

/**
 * A stand-in for the structured logger the four handlers take.
 *
 * It records whole events rather than their string form, so a test can assert
 * on one field without reaching into JSON. The parameter type matches
 * `createLogger` exactly — including the `string` arm, which exists because the
 * adapters log plain strings through the same object. Four copies of this
 * helper used to live in the handler tests with the `string` arm missing; none
 * of them were type-checked, so nothing said so.
 *
 * @returns {{ info: (event: Record<string, unknown> | string) => void, warn: (event: Record<string, unknown> | string) => void, error: (event: Record<string, unknown> | string) => void, events: (Record<string, unknown> | string)[] }} the logger
 */
export function recordingHandlerLogger() {
  /** @type {(Record<string, unknown> | string)[]} */
  const events = [];
  /** @param {Record<string, unknown> | string} event - the event */
  const push = (event) => {
    events.push(event);
  };
  return { events, info: push, warn: push, error: push };
}

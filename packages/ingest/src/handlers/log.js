// @ts-check

/**
 * Structured logging.
 *
 * CloudWatch charges by ingested byte and retention is seven days, so lines are
 * JSON (queryable with Logs Insights, no parsing rules) and deliberately small.
 * A `runId` ties every line of one invocation together, which is the difference
 * between diagnosing a failed run and reading a wall of interleaved output.
 */

/**
 * @param {object} base - fields added to every line
 * @returns {{ info: (event: Record<string, unknown> | string) => void, warn: (event: Record<string, unknown> | string) => void, error: (event: Record<string, unknown> | string) => void }} the logger
 */
export function createLogger(base) {
  /**
   * @param {'info' | 'warn' | 'error'} level - the level
   * @returns {(event: Record<string, unknown> | string) => void} the log function
   */
  const at = (level) => (event) => {
    // A string is wrapped, not spread. The adapters take `Pick<Console, 'warn'>`
    // and log plain strings, while this logger takes an object — and spreading a
    // string yields one key per character. Every "skipped N of M items" warning
    // a worker has ever emitted was a 57-key map of single letters; the `any` in
    // the Adapter typedef is why the checker never said so.
    const fields = typeof event === 'string' ? { message: event } : event;
    const line = JSON.stringify({ level, ...base, ...fields });
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  };

  return { info: at('info'), warn: at('warn'), error: at('error') };
}

/**
 * A short, unique-enough id for one invocation.
 *
 * @param {() => number} [random] - randomness, injected for tests
 * @returns {string} the id
 */
export function runId(random = Math.random) {
  return random().toString(36).slice(2, 10).padEnd(8, '0');
}

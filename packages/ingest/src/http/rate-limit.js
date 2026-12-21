// @ts-check

/**
 * A minimum gap between requests, applied per source.
 *
 * Deliberately the simplest thing that works: adapters make requests in
 * sequence, so one gap enforced before each request is enough. A token bucket
 * would allow bursts, which is exactly what a public API with an undocumented
 * limit does not want from us.
 */

/**
 * Create a gate that spaces calls at least `minIntervalMs` apart.
 *
 * @param {object} options - options
 * @param {number} options.minIntervalMs - minimum gap between calls
 * @param {() => number} [options.now] - clock, injected for tests
 * @param {(ms: number) => Promise<void>} [options.sleep] - delay, injected for tests
 * @returns {() => Promise<void>} await this immediately before each request
 */
export function createRateLimiter({ minIntervalMs, now = Date.now, sleep = defaultSleep }) {
  let nextAllowedAt = 0;

  return async function waitTurn() {
    const current = now();
    const waitFor = nextAllowedAt - current;
    if (waitFor > 0) {
      await sleep(waitFor);
    }
    nextAllowedAt = Math.max(current, nextAllowedAt) + minIntervalMs;
  };
}

/**
 * @param {number} ms - milliseconds to wait
 * @returns {Promise<void>} a promise that resolves after the delay
 */
export function defaultSleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

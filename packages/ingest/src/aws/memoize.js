// @ts-check

/**
 * Build-once-and-keep, shared by the client modules.
 *
 * In its own file, with no AWS import of its own, so that a handler needing one
 * client does not pull in the packages for the other three. They are marked
 * external in the bundle, and an external import cannot be tree-shaken — the
 * bundler has no way to know whether importing it has side effects — so one
 * module exporting all four clients put all four into every Lambda. The API,
 * which uses DynamoDB alone, was loading the SQS and SSM packages at every cold
 * start to use neither.
 */

/** Every memoized value's reset, so tests can drop them all. */
/** @type {(() => void)[]} */
const resets = [];

/**
 * Build a value once and keep it.
 *
 * Lambda reuses a warm container across invocations, and a client owns an HTTPS
 * connection pool, so building one per invocation throws the pool away and pays
 * for a new TLS handshake every time.
 *
 * Memoized rather than built at module load so that importing a client module —
 * which the tests do — does not construct an SDK client as a side effect.
 *
 * @template T
 * @param {() => T} build - makes the value
 * @returns {() => T} a function returning the same value every time
 */
export function once(build) {
  /** @type {T | undefined} */
  let value;
  resets.push(() => {
    value = undefined;
  });
  return () => {
    value ??= build();
    return value;
  };
}

/**
 * Drop every memoized client. Tests call this; a Lambda never needs to.
 *
 * @returns {void} nothing
 */
export function resetClients() {
  for (const reset of resets) {
    reset();
  }
}

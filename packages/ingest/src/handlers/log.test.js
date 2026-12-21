// @ts-check

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createLogger, runId } from './log.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createLogger', () => {
  it('writes one JSON line per call', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    createLogger({ runId: 'abc12345', lambda: 'worker' }).info({ event: 'test', count: 3 });

    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toEqual({
      level: 'info',
      runId: 'abc12345',
      lambda: 'worker',
      event: 'test',
      count: 3,
    });
  });

  it('ties every line of an invocation together', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const logger = createLogger({ runId: 'abc12345' });

    logger.info({ event: 'one' });
    logger.info({ event: 'two' });

    const ids = log.mock.calls.map((call) => JSON.parse(String(call[0])).runId);
    expect(ids).toEqual(['abc12345', 'abc12345']);
  });

  it('sends warnings and errors to the right stream', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logger = createLogger({});

    logger.warn({ event: 'careful' });
    logger.error({ event: 'broken' });

    expect(JSON.parse(String(warn.mock.calls[0]?.[0])).level).toBe('warn');
    expect(JSON.parse(String(error.mock.calls[0]?.[0])).level).toBe('error');
  });

  it('lets the event override a base field rather than writing both', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    createLogger({ source: 'adzuna' }).info({ source: 'greenhouse' });

    expect(JSON.parse(String(log.mock.calls[0]?.[0])).source).toBe('greenhouse');
  });
});

describe('runId', () => {
  it('is eight characters, so log lines stay small', () => {
    expect(runId(() => 0.123456789)).toHaveLength(8);
  });

  it('pads a short value rather than returning a stub', () => {
    expect(runId(() => 0)).toBe('00000000');
  });

  it('differs between invocations', () => {
    expect(runId()).not.toBe(runId());
  });
});

describe('createLogger: plain strings', () => {
  /**
   * @param {(log: ReturnType<typeof createLogger>) => void} use - what to log
   * @returns {Record<string, unknown>} the parsed line
   */
  function capture(use) {
    /** @type {string[]} */
    const written = [];
    const spy = vi.spyOn(console, 'warn').mockImplementation((/** @type {any} */ line) => {
      written.push(line);
    });
    use(createLogger({ runId: 'abcd1234', lambda: 'worker' }));
    spy.mockRestore();
    return JSON.parse(written[0] ?? '{}');
  }

  it('wraps a string as a message instead of spreading it', () => {
    // Spreading a string gives one key per character. Every "skipped N of M
    // items" warning an adapter emitted used to arrive as a map of letters.
    const line = capture((log) => log.warn('greenhouse: skipped 3 of 4 items'));

    expect(line.message).toBe('greenhouse: skipped 3 of 4 items');
    expect(line).not.toHaveProperty('0');
  });

  it('keeps the base fields alongside a string message', () => {
    const line = capture((log) => log.warn('something'));
    expect(line).toMatchObject({ level: 'warn', runId: 'abcd1234', lambda: 'worker' });
  });

  it('produces a line with four keys, not fifty-seven', () => {
    const line = capture((log) => log.warn('greenhouse: skipped 3 of 4 items'));
    expect(Object.keys(line)).toEqual(['level', 'runId', 'lambda', 'message']);
  });

  it('still spreads an object event', () => {
    const line = capture((log) => log.warn({ event: 'greenhouse.board_failed', board: 'stripe' }));
    expect(line).toMatchObject({ event: 'greenhouse.board_failed', board: 'stripe' });
    expect(line).not.toHaveProperty('message');
  });

  it('handles an empty string without inventing keys', () => {
    const line = capture((log) => log.warn(''));
    expect(line.message).toBe('');
  });
});

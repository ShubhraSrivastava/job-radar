// @ts-check

import { describe, expect, it } from 'vitest';

import { createRateLimiter, defaultSleep } from './rate-limit.js';

/**
 * A controllable clock whose `sleep` advances it, as a real wait would.
 *
 * @param {number} [start] - the starting instant
 * @returns {{ now: () => number, sleep: (ms: number) => Promise<void>, advance: (ms: number) => void, sleeps: number[] }} the clock
 */
function fakeClock(start = 1_000_000) {
  let current = start;
  /** @type {number[]} */
  const sleeps = [];
  return {
    sleeps,
    now: () => current,
    sleep: async (ms) => {
      sleeps.push(ms);
      current += ms;
    },
    advance: (ms) => {
      current += ms;
    },
  };
}

describe('createRateLimiter', () => {
  it('lets the first call through at once', async () => {
    const clock = fakeClock();
    const waitTurn = createRateLimiter({ minIntervalMs: 1100, ...clock });

    await waitTurn();

    expect(clock.sleeps).toEqual([]);
  });

  it('spaces back-to-back calls by the interval', async () => {
    const clock = fakeClock();
    const waitTurn = createRateLimiter({ minIntervalMs: 1100, ...clock });

    await waitTurn();
    await waitTurn();
    await waitTurn();

    expect(clock.sleeps).toEqual([1100, 1100]);
  });

  it('does not wait when enough time has already passed', async () => {
    const clock = fakeClock();
    const waitTurn = createRateLimiter({ minIntervalMs: 1100, ...clock });

    await waitTurn();
    clock.advance(5000);
    await waitTurn();

    expect(clock.sleeps).toEqual([]);
  });

  it('waits only the remainder when some time has passed', async () => {
    const clock = fakeClock();
    const waitTurn = createRateLimiter({ minIntervalMs: 1100, ...clock });

    await waitTurn();
    clock.advance(400);
    await waitTurn();

    expect(clock.sleeps).toEqual([700]);
  });

  it('does not accumulate credit during a long idle period', async () => {
    const clock = fakeClock();
    const waitTurn = createRateLimiter({ minIntervalMs: 1100, ...clock });

    await waitTurn();
    clock.advance(60_000);
    await waitTurn();
    await waitTurn();

    // One free call after the idle gap, then back to the interval — a bucket
    // would have handed out 54 free calls here.
    expect(clock.sleeps).toEqual([1100]);
  });

  it('is a no-op when the interval is zero', async () => {
    const clock = fakeClock();
    const waitTurn = createRateLimiter({ minIntervalMs: 0, ...clock });

    await waitTurn();
    await waitTurn();

    expect(clock.sleeps).toEqual([]);
  });

  it('gives each limiter its own schedule, so one source cannot slow another', async () => {
    const clock = fakeClock();
    const adzuna = createRateLimiter({ minIntervalMs: 1100, ...clock });
    const greenhouse = createRateLimiter({ minIntervalMs: 1100, ...clock });

    await adzuna();
    await greenhouse();

    expect(clock.sleeps).toEqual([]);
  });
});

describe('defaultSleep', () => {
  it('resolves after the delay', async () => {
    const before = Date.now();
    await defaultSleep(5);
    expect(Date.now() - before).toBeGreaterThanOrEqual(4);
  });
});

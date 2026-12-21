// @ts-check

import { describe, expect, it } from 'vitest';

import { apiEnv, dispatcherEnv, publisherEnv, workerEnv } from './env.js';

describe('workerEnv', () => {
  it('accepts a minimal environment and fills in the defaults', () => {
    expect(workerEnv({ TABLE_NAME: 'JobRadar' })).toEqual({
      TABLE_NAME: 'JobRadar',
      AWS_REGION: 'ap-south-1',
      ADZUNA_PARAM_PREFIX: '/job-radar/adzuna',
    });
  });

  it('names the missing variable rather than failing later as undefined', () => {
    expect(() => workerEnv({})).toThrow(/TABLE_NAME/);
  });

  it('rejects an empty table name', () => {
    expect(() => workerEnv({ TABLE_NAME: '' })).toThrow(/TABLE_NAME/);
  });
});

describe('dispatcherEnv', () => {
  it('requires a queue URL', () => {
    expect(() => dispatcherEnv({ TABLE_NAME: 'JobRadar' })).toThrow(/QUEUE_URL/);
  });

  it('rejects a queue URL that is not a URL', () => {
    expect(() => dispatcherEnv({ TABLE_NAME: 'JobRadar', QUEUE_URL: 'queue' })).toThrow(
      /QUEUE_URL/,
    );
  });

  it('accepts a real queue URL', () => {
    const env = dispatcherEnv({
      TABLE_NAME: 'JobRadar',
      QUEUE_URL: 'https://sqs.ap-south-1.amazonaws.com/1/job-radar',
    });
    expect(env.QUEUE_URL).toBe('https://sqs.ap-south-1.amazonaws.com/1/job-radar');
  });
});

describe('publisherEnv', () => {
  it('coerces the numeric settings from strings, which is all Lambda can give', () => {
    const env = publisherEnv({
      TABLE_NAME: 'JobRadar',
      BUCKET_NAME: 'job-radar-site',
      TREND_WINDOW_DAYS: '30',
      POSTING_LIMIT: '500',
    });
    expect(env.TREND_WINDOW_DAYS).toBe(30);
    expect(env.POSTING_LIMIT).toBe(500);
  });

  it('defaults the window and the limit', () => {
    const env = publisherEnv({ TABLE_NAME: 'JobRadar', BUCKET_NAME: 'job-radar-site' });
    expect(env).toMatchObject({ TREND_WINDOW_DAYS: 90, POSTING_LIMIT: 2000 });
  });

  it('refuses a window longer than the skill counts are kept', () => {
    expect(() =>
      publisherEnv({ TABLE_NAME: 'T', BUCKET_NAME: 'B', TREND_WINDOW_DAYS: '500' }),
    ).toThrow(/TREND_WINDOW_DAYS/);
  });

  it('refuses a non-numeric window', () => {
    expect(() =>
      publisherEnv({ TABLE_NAME: 'T', BUCKET_NAME: 'B', TREND_WINDOW_DAYS: 'ninety' }),
    ).toThrow(/TREND_WINDOW_DAYS/);
  });
});

describe('apiEnv', () => {
  it('defaults the secret parameter and the CORS origin', () => {
    expect(apiEnv({ TABLE_NAME: 'JobRadar' })).toMatchObject({
      API_SECRET_PARAM: '/job-radar/api-secret',
      ALLOWED_ORIGIN: '*',
    });
  });
});

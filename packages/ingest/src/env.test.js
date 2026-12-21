// @ts-check

import { describe, expect, it } from 'vitest';

import { apiEnv, dispatcherEnv, publisherEnv, workerEnv } from './env.js';

describe('workerEnv', () => {
  it('accepts a minimal environment and fills in the defaults', () => {
    expect(workerEnv({ TABLE_NAME: 'JobRadar' })).toEqual({
      TABLE_NAME: 'JobRadar',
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
  it('needs only a table name', () => {
    // The shared secret and the CORS origin both went when the Function URL
    // moved behind CloudFront: the browser calls /api/* on the dashboard's own
    // origin, and the URL's AWS_IAM auth does the job the secret pretended to.
    expect(apiEnv({ TABLE_NAME: 'JobRadar' })).toEqual({ TABLE_NAME: 'JobRadar' });
  });

  it('still refuses a missing table name', () => {
    expect(() => apiEnv({})).toThrow(/TABLE_NAME/);
  });

  it('no longer carries an allowed origin or a secret parameter', () => {
    const env = apiEnv({ TABLE_NAME: 'JobRadar' });
    expect(env).not.toHaveProperty('ALLOWED_ORIGIN');
    expect(env).not.toHaveProperty('API_SECRET_PARAM');
  });
});

describe('dispatcherEnv', () => {
  it('needs no table name, because the dispatcher never touches the table', () => {
    // Tied to the IAM policy: the dispatcher's role grants no DynamoDB access,
    // so demanding a table name here would describe a permission it lacks.
    expect(
      dispatcherEnv({ QUEUE_URL: 'https://sqs.ap-south-1.amazonaws.com/1/job-radar' }),
    ).toEqual({ QUEUE_URL: 'https://sqs.ap-south-1.amazonaws.com/1/job-radar' });
  });

  it('still requires a queue url', () => {
    expect(() => dispatcherEnv({})).toThrow(/QUEUE_URL/);
  });

  it('rejects a queue url that is not a url', () => {
    expect(() => dispatcherEnv({ QUEUE_URL: 'job-radar' })).toThrow(/QUEUE_URL/);
  });
});

describe('every environment', () => {
  it('no longer declares AWS_REGION, which nothing read', () => {
    // The SDK takes the region from the environment itself. Validating it here
    // implied a control this code does not have.
    expect(workerEnv({ TABLE_NAME: 'JobRadar' })).not.toHaveProperty('AWS_REGION');
    expect(publisherEnv({ TABLE_NAME: 'JobRadar', BUCKET_NAME: 'b' })).not.toHaveProperty(
      'AWS_REGION',
    );
  });
});

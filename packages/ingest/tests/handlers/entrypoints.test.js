// @ts-check

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { SQSClient, SendMessageBatchCommand } from '@aws-sdk/client-sqs';
import { GetParametersCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearCredentialCache } from '../../src/aws/params.js';
import { resetClients } from '../../src/aws/clients.js';
import { clearSourcesConfigCache } from '../../src/config/load-sources.js';

/**
 * The four Lambda entry points, with the AWS SDK itself mocked.
 *
 * Every other test in this package injects its dependencies, which is faster and
 * clearer — but it skips the code production actually enters: reading the
 * environment, constructing the real clients, and wiring them together. That
 * path is only reachable by standing in at the SDK layer, which is exactly what
 * `aws-sdk-client-mock` is for.
 */

const documents = mockClient(DynamoDBDocumentClient);
const dynamo = mockClient(DynamoDBClient);
const s3 = mockClient(S3Client);
const sqs = mockClient(SQSClient);
const ssm = mockClient(SSMClient);

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  for (const client of [documents, dynamo, s3, sqs, ssm]) {
    client.reset();
  }
  clearCredentialCache();
  clearSourcesConfigCache();
  resetClients();
  process.env.TABLE_NAME = 'JobRadar-test';
  // AWS_REGION is still set because the SDK itself reads it; the env schemas no
  // longer do.
  process.env.AWS_REGION = 'ap-south-1';
  process.env.ALLOWED_ORIGIN = 'https://radar.example';
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

afterAll(() => {
  for (const client of [documents, dynamo, s3, sqs, ssm]) {
    client.restore();
  }
});

describe('dispatcher handler', () => {
  it('reads the real config and queues the enabled sources', async () => {
    process.env.QUEUE_URL = 'https://sqs.ap-south-1.amazonaws.com/1/job-radar';
    sqs.on(SendMessageBatchCommand).resolves({ Successful: [], Failed: [] });

    const { handler } = await import('../../src/handlers/dispatcher.js');
    const result = await handler();

    // config/sources.json has Lever disabled, which is what this asserts: the
    // handler loads the repository's own config, not a fixture.
    expect(result.queued).toEqual(['adzuna', 'greenhouse']);
    expect(result.skipped).toEqual(['lever']);
    expect(sqs.commandCalls(SendMessageBatchCommand)).toHaveLength(1);
  });

  it('fails before sending anything when the queue URL is missing', async () => {
    delete process.env.QUEUE_URL;

    const { handler } = await import('../../src/handlers/dispatcher.js');
    await expect(handler()).rejects.toThrow(/QUEUE_URL/);
    expect(sqs.commandCalls(SendMessageBatchCommand)).toHaveLength(0);
  });
});

describe('worker handler', () => {
  it('returns only the partial-batch response Lambda reads', async () => {
    // A bad message is the simplest way to reach the response shape without a
    // network call, and the shape is the contract with Lambda.
    const { handler } = await import('../../src/handlers/worker.js');
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await handler({ Records: [{ messageId: 'm1', body: 'not json' }] });

    expect(Object.keys(response)).toEqual(['batchItemFailures']);
    expect(response.batchItemFailures).toEqual([{ itemIdentifier: 'm1' }]);
  });

  it('constructs a document client that reaches DynamoDB', async () => {
    documents.on(GetCommand).resolves({});
    documents.on(PutCommand).resolves({});
    documents.on(UpdateCommand).resolves({});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const { handler } = await import('../../src/handlers/worker.js');
    // Lever is disabled in config/sources.json, so this records nothing and
    // fetches nothing, but it does exercise client construction and env parsing.
    const response = await handler({
      Records: [{ messageId: 'm1', body: JSON.stringify({ source: 'lever' }) }],
    });

    expect(response.batchItemFailures).toEqual([]);
  });

  it('fails when TABLE_NAME is absent', async () => {
    delete process.env.TABLE_NAME;

    const { handler } = await import('../../src/handlers/worker.js');
    await expect(handler({ Records: [] })).rejects.toThrow(/TABLE_NAME/);
  });
});

describe('publisher handler', () => {
  it('writes the three documents to the configured bucket', async () => {
    process.env.BUCKET_NAME = 'job-radar-site';
    process.env.TREND_WINDOW_DAYS = '7';
    documents.on(QueryCommand).resolves({ Items: [] });
    documents.on(GetCommand).resolves({});
    s3.on(PutObjectCommand).resolves({});
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const { handler } = await import('../../src/handlers/publisher.js');
    const result = await handler();

    expect(result).toMatchObject({ postings: 0, skills: 0 });
    expect(
      s3
        .commandCalls(PutObjectCommand)
        .map((call) => call.args[0].input.Key)
        .sort(),
    ).toEqual(['data/meta.json', 'data/postings.json', 'data/trends.json']);
  });

  it('fails before writing anything when the bucket is missing', async () => {
    delete process.env.BUCKET_NAME;

    const { handler } = await import('../../src/handlers/publisher.js');
    await expect(handler()).rejects.toThrow(/BUCKET_NAME/);
    expect(s3.commandCalls(PutObjectCommand)).toHaveLength(0);
  });
});

describe('api handler', () => {
  it('reads the shared secret from SSM rather than from an environment variable', async () => {
    // A Lambda's environment variables are visible to anyone who can read the
    // function's configuration; Parameter Store is where CLAUDE.md puts keys.
    ssm.on(GetParametersCommand).resolves({
      Parameters: [{ Name: '/job-radar/api-secret', Value: 'the-secret' }],
    });
    documents.on(QueryCommand).resolves({ Items: [] });

    const { handler } = await import('../../src/handlers/api.js');
    const response = await handler({
      rawPath: '/saved',
      requestContext: { http: { method: 'GET' } },
      headers: { 'x-api-key': 'the-secret' },
    });

    expect(response.statusCode).toBe(200);
    expect(ssm.commandCalls(GetParametersCommand)[0]?.args[0].input).toMatchObject({
      Names: ['/job-radar/api-secret'],
      WithDecryption: true,
    });
  });

  it('refuses a wrong key without reading the table', async () => {
    ssm.on(GetParametersCommand).resolves({
      Parameters: [{ Name: '/job-radar/api-secret', Value: 'the-secret' }],
    });
    documents.on(QueryCommand).resolves({ Items: [] });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { handler } = await import('../../src/handlers/api.js');
    const response = await handler({
      rawPath: '/saved',
      requestContext: { http: { method: 'GET' } },
      headers: { 'x-api-key': 'guessed' },
    });

    expect(response.statusCode).toBe(401);
    expect(documents.commandCalls(QueryCommand)).toHaveLength(0);
  });

  it('fails at cold start when the secret parameter is absent', async () => {
    ssm.on(GetParametersCommand).resolves({ Parameters: [] });

    const { handler } = await import('../../src/handlers/api.js');
    await expect(
      handler({ rawPath: '/saved', requestContext: { http: { method: 'GET' } }, headers: {} }),
    ).rejects.toThrow(/missing SSM parameter/);
  });
});

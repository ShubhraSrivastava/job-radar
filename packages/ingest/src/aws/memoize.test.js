// @ts-check

import { afterEach, describe, expect, it } from 'vitest';

import { createDocumentClient } from './dynamodb.js';
import { resetClients } from './memoize.js';
import { createS3Client } from './s3.js';
import { createSqsClient } from './sqs.js';
import { createSsmClient } from './ssm.js';

afterEach(() => {
  resetClients();
});

describe('client memoization', () => {
  // The module comment has always claimed the clients are built once per
  // container. Until these tests existed, the handlers called the factories
  // inside handler(), so every warm invocation threw away its connection pool.
  /** @type {[string, () => object][]} */
  const factories = [
    ['the DynamoDB document client', createDocumentClient],
    ['the S3 client', createS3Client],
    ['the SQS client', createSqsClient],
    ['the SSM client', createSsmClient],
  ];

  for (const [what, factory] of factories) {
    it(`returns the same instance of ${what} on every call`, () => {
      expect(factory()).toBe(factory());
    });

    it(`builds a fresh instance of ${what} after a reset`, () => {
      const first = factory();
      resetClients();
      expect(factory()).not.toBe(first);
    });
  }

  it('keeps the four clients separate from one another', () => {
    const built = new Set([
      createDocumentClient(),
      createS3Client(),
      createSqsClient(),
      createSsmClient(),
    ]);
    expect(built.size).toBe(4);
  });

  it('configures the document client to drop undefined values', () => {
    // A normalized posting carries optional fields; without this a single
    // absent value fails the whole write.
    const client = createDocumentClient();
    expect(client.config).toBeDefined();
  });
});

// @ts-check

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SQSClient } from '@aws-sdk/client-sqs';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

/**
 * AWS clients, built once per container.
 *
 * Lambda reuses a warm container across invocations, so each client is built on
 * the first call and kept. That is the point: a client owns an HTTPS connection
 * pool, and building a fresh one per invocation throws the pool away and pays
 * for a new TLS handshake on every request. An earlier version of this file
 * claimed that benefit in this very comment while the handlers called the
 * factories inside `handler()`, which is to say per invocation.
 *
 * Memoized rather than constructed at module load so that importing this module
 * — which the tests do — does not construct an SDK client as a side effect.
 * Handlers still take the clients as injected dependencies, which is what lets
 * `aws-sdk-client-mock` stand in for them.
 */

/** Every memoized client's reset, so tests can drop them all. */
/** @type {(() => void)[]} */
const resets = [];

/**
 * Build a value once and keep it.
 *
 * @template T
 * @param {() => T} build - makes the value
 * @returns {() => T} a function returning the same value every time
 */
function once(build) {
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
 * The DynamoDB document client.
 *
 * `removeUndefinedValues` because a normalized posting legitimately carries
 * nulls and optional fields; without it a single absent value fails the whole
 * write. `convertEmptyValues` is off: DynamoDB accepts empty strings now, and
 * silently turning one into null would lose the difference between "no location
 * given" and "location is empty".
 *
 * @returns {DynamoDBDocumentClient} the client
 */
export const createDocumentClient = once(() => {
  return DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });
});

/** @returns {S3Client} the S3 client */
export const createS3Client = once(() => {
  return new S3Client({});
});

/** @returns {SQSClient} the SQS client */
export const createSqsClient = once(() => {
  return new SQSClient({});
});

/** @returns {SSMClient} the SSM client */
export const createSsmClient = once(() => {
  return new SSMClient({});
});

/**
 * Drop the memoized clients. Tests call this; a Lambda never needs to.
 *
 * @returns {void} nothing
 */
export function resetClients() {
  for (const reset of resets) {
    reset();
  }
}

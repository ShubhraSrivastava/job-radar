// @ts-check

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SQSClient } from '@aws-sdk/client-sqs';
import { SSMClient } from '@aws-sdk/client-ssm';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

/**
 * AWS clients, built once per container.
 *
 * Lambda reuses a warm container across invocations, so building these at module
 * scope means the TLS handshake and credential fetch happen on the cold start
 * rather than on every request. Handlers still take them as injected
 * dependencies, which is what lets `aws-sdk-client-mock` stand in for them.
 */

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
export function createDocumentClient() {
  return DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });
}

/** @returns {S3Client} the S3 client */
export function createS3Client() {
  return new S3Client({});
}

/** @returns {SQSClient} the SQS client */
export function createSqsClient() {
  return new SQSClient({});
}

/** @returns {SSMClient} the SSM client */
export function createSsmClient() {
  return new SSMClient({});
}

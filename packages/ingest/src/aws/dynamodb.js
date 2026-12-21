// @ts-check

import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

import { once } from './memoize.js';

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
export const createDocumentClient = once(() =>
  DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  }),
);

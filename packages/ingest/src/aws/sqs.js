// @ts-check

import { SQSClient } from '@aws-sdk/client-sqs';

import { once } from './memoize.js';

/** @returns {SQSClient} the SQS client */
export const createSqsClient = once(() => new SQSClient({}));

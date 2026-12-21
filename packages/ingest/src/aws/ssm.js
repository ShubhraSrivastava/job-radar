// @ts-check

import { SSMClient } from '@aws-sdk/client-ssm';

import { once } from './memoize.js';

/** @returns {SSMClient} the SSM client */
export const createSsmClient = once(() => new SSMClient({}));

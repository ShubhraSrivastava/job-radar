// @ts-check

import { S3Client } from '@aws-sdk/client-s3';

import { once } from './memoize.js';

/** @returns {S3Client} the S3 client */
export const createS3Client = once(() => new S3Client({}));

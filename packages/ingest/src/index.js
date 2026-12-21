// @ts-check

/**
 * Public surface of `@job-radar/ingest`.
 *
 * Adapters (M2) and the Lambda handlers plus local runner (M3) land here.
 * For now it re-exports the data-contract version, which is also what proves
 * the workspace link to `@job-radar/core` resolves.
 */

import { DATA_CONTRACT_VERSION } from '@job-radar/core';

export { DATA_CONTRACT_VERSION };

// @ts-check

import { prepareDist } from '../../../scripts/dist-preview.js';

/**
 * Put the production bundle's data where `vite preview` can serve it.
 *
 * The work itself lives in `scripts/dist-preview.js`, shared with the
 * screenshot script so the pictures and the smoke test look at the same build
 * reading the same document prefix.
 *
 * @returns {Promise<void>} nothing
 */
export default async function globalSetup() {
  await prepareDist();
}

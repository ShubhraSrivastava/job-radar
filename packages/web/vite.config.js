// @ts-check

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Vite configuration for the dashboard.
 *
 * `base` is relative so the built bundle works from the CloudFront root without
 * being told the distribution's domain, which is the same reason the API is on
 * the same origin.
 *
 * The dev server proxies nothing: `/data/*` is served straight out of `public/`
 * by Vite, and `/api/*` has no local equivalent — there is no DynamoDB here. The
 * saved-state panel is expected to fail in `npm run dev` and says so on screen
 * rather than pretending to work.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  server: {
    port: 5173,
  },
});

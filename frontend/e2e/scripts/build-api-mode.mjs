#!/usr/bin/env node
/**
 * Builds both apps in API mode into separate output folders, so the mock-mode
 * builds used by the main journeys are untouched:
 *   frontend/city/dist-api   (VITE_DATA_MODE=api)
 *   frontend/web/.next-api   (NEXT_PUBLIC_DATA_MODE=api, NEXT_DIST_DIR=.next-api)
 *
 *   pnpm --filter @grooveli/frontend-e2e build:api
 */
import { execSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const run = (cmd, env) => execSync(cmd, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });

run('pnpm --filter @grooveli/city exec vite build --outDir dist-api --emptyOutDir', { VITE_DATA_MODE: 'api' });
run('pnpm --filter @grooveli/web exec next build', { NEXT_PUBLIC_DATA_MODE: 'api', NEXT_DIST_DIR: '.next-api' });
console.log('✓ API-mode builds ready (frontend/city/dist-api, frontend/web/.next-api)');

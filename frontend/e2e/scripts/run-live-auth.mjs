#!/usr/bin/env node
/**
 * Runs the LIVE API-mode authentication journeys (tests/api-auth.live.spec.ts)
 * against the real backend through the same-origin proxy.
 *
 * Credentials come only from the git-ignored seed-verification file
 * (frontend/seed-preparation/.env.verification.local, override with
 * VERIFY_ENV_FILE) and are passed to Playwright as environment variables.
 * They are never written to disk, logged or put in reports: every line of
 * Playwright output is scrubbed of the secret values before it is printed,
 * and the API config records no traces, screenshots or video in live runs.
 *
 * Budget: 2 logins (candidate + one multi-membership member). No retries.
 *
 *   pnpm --filter @grooveli/frontend-e2e build:api   # first
 *   pnpm --filter @grooveli/frontend-e2e test:api:live
 */
import { spawn } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const file = process.env.VERIFY_ENV_FILE ?? resolve(here, '..', '..', 'seed-preparation', '.env.verification.local');
if (!existsSync(file)) {
  console.error('✗ Verification credentials file not found (frontend/seed-preparation/.env.verification.local).');
  process.exit(1);
}
const vars = {};
for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) vars[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const need = ['VERIFY_CANDIDATE_EMAIL', 'VERIFY_CANDIDATE_PASSWORD', 'VERIFY_ORG_ADMIN_EMAIL', 'VERIFY_ORG_ADMIN_PASSWORD'];
const missing = need.filter((k) => !vars[k]);
if (missing.length) {
  console.error(`✗ Missing keys in the verification file: ${missing.join(', ')}`);
  process.exit(1);
}
let target = vars.GROOVELI_API_URL || 'https://grooveli-city.onrender.com';
target = new URL(target).origin; // the proxy appends /api/v1 itself

const secrets = need.map((k) => vars[k]).filter((v) => v.length >= 4);
const scrub = (text) => secrets.reduce((t, s) => t.split(s).join('[redacted]'), text);

// Extra arguments (e.g. -g "member") are passed to Playwright; they never contain credentials.
const extra = process.argv.slice(2).filter((a) => /^[\w\s.:=-]+$/.test(a));
const child = spawn('npx', ['playwright', 'test', '-c', 'playwright.api.config.ts', '--project', 'desktop-chromium', ...extra], {
  cwd: resolve(here, '..'),
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    E2E_LIVE: '1',
    API_PROXY_TARGET: target,
    E2E_CANDIDATE_EMAIL: vars.VERIFY_CANDIDATE_EMAIL,
    E2E_CANDIDATE_PASSWORD: vars.VERIFY_CANDIDATE_PASSWORD,
    E2E_MEMBER_EMAIL: vars.VERIFY_ORG_ADMIN_EMAIL,
    E2E_MEMBER_PASSWORD: vars.VERIFY_ORG_ADMIN_PASSWORD,
  },
});
child.stdout.on('data', (d) => process.stdout.write(scrub(String(d))));
child.stderr.on('data', (d) => process.stderr.write(scrub(String(d))));
child.on('close', (code) => process.exit(code ?? 1));

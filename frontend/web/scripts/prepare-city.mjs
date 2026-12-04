/**
 * Serves the city build from the web app, as the Vercel build does
 * (vercel.json copies frontend/city/dist → frontend/web/public/city).
 * In production mode (`next start`, Vercel) next.config.mjs rewrites /city to
 * these static files instead of proxying to the Vite server.
 *
 *   pnpm --filter @grooveli/web city:prepare   # build the city, then copy it
 *   pnpm --filter @grooveli/web city:copy      # copy an existing city build (--skip-build)
 *   pnpm --filter @grooveli/web city:copy:api  # copy the API-mode city build (frontend/city/dist-api)
 *
 * The copy (frontend/web/public/city/) is a generated artifact and is git-ignored.
 */
import { cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(__dirname, '..');
const cityRoot = resolve(webRoot, '../city');
// --from <folder>: copy another city build output (e.g. dist-api for the API-mode e2e build).
const fromIndex = process.argv.indexOf('--from');
const fromDir = fromIndex > -1 ? process.argv[fromIndex + 1] : 'dist';
if (!/^[\w.-]+$/.test(fromDir ?? '')) {
  console.error('❌ --from expects a folder name inside frontend/city');
  process.exit(1);
}
const cityDist = resolve(cityRoot, fromDir);
const webPublicCity = resolve(webRoot, 'public/city');
const skipBuild = process.argv.includes('--skip-build');

console.log('📦 Preparing 3D City static bundle for Next.js...');

if (!skipBuild) {
  try {
    console.log('🔨 Building @grooveli/city...');
    execSync('pnpm --filter @grooveli/city build', {
      cwd: resolve(webRoot, '../..'),
      stdio: 'inherit',
    });
  } catch (err) {
    console.warn('⚠️ Building directly inside city directory...', err);
    execSync('npx vite build', {
      cwd: cityRoot,
      stdio: 'inherit',
    });
  }
}

if (!existsSync(resolve(cityDist, 'index.html'))) {
  console.error(`❌ City build not found at ${cityDist}. Run "pnpm --filter @grooveli/city build" (or "pnpm --filter @grooveli/web city:prepare") first.`);
  process.exit(1);
}

// Copy city dist to frontend/web/public/city
mkdirSync(resolve(webRoot, 'public'), { recursive: true });
rmSync(webPublicCity, { recursive: true, force: true });
cpSync(cityDist, webPublicCity, { recursive: true });

console.log(`✅ 3D City (built ${statSync(resolve(cityDist, 'index.html')).mtime.toISOString()}) copied into frontend/web/public/city`);

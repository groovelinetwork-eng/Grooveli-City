import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
const CITY_DEV_ORIGIN = process.env.CITY_DEV_ORIGIN || 'http://localhost:3001';
const isVercel = Boolean(process.env.VERCEL);
const isProduction = process.env.NODE_ENV === 'production' || isVercel;

// Data-mode guard (frontend/docs/integration/ARCHITECTURE.md §Data modes). A production
// deployment must choose mock or api explicitly so demo data is never shown by
// default; API mode through the same-origin proxy needs a backend target.
const isProductionDeployment = process.env.VERCEL_ENV === 'production' || process.env.GROOVELI_DEPLOY_ENV === 'production';
const dataMode = process.env.NEXT_PUBLIC_DATA_MODE?.trim();
if (dataMode && dataMode !== 'mock' && dataMode !== 'api') {
  throw new Error(`Invalid NEXT_PUBLIC_DATA_MODE "${dataMode}": expected "mock" or "api".`);
}
if (isProductionDeployment && !dataMode) {
  throw new Error('NEXT_PUBLIC_DATA_MODE must be set explicitly ("mock" or "api") for production deployments.');
}
if (isProductionDeployment && dataMode === 'api' && (process.env.NEXT_PUBLIC_API_BASE_URL || '/api/v1').startsWith('/') && !process.env.API_PROXY_TARGET) {
  throw new Error('API mode uses the same-origin proxy: set API_PROXY_TARGET (server-only) to the backend origin.');
}

const nextConfig = {
  // Separate output folder for a second build (e.g. the API-mode e2e build in .next-api); default .next.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  transpilePackages: ['@grooveli/shared', '@grooveli/frontend-domain'],
  poweredByHeader: false,
  // Monorepo root (pnpm workspace) for output file tracing.
  outputFileTracingRoot: join(dirname(fileURLToPath(import.meta.url)), '../..'),

  // In dev: proxy /city to Vite dev server.
  // In production / Vercel: city is built and served from public/city/ (static files).
  async rewrites() {
    if (isProduction || isVercel) {
      return [
        { source: '/city', destination: '/city/index.html' },
        { source: '/city/', destination: '/city/index.html' },
      ];
    }
    return [
      { source: '/city', destination: `${CITY_DEV_ORIGIN}/city/` },
      { source: '/city/:path*', destination: `${CITY_DEV_ORIGIN}/city/:path*` },
    ];
  },

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;

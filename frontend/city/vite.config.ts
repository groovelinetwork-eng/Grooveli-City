import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { apiProxyPlugin } from './vite.api-proxy';

/**
 * City app. Served under /city/ so it works both standalone
 * (http://localhost:3001/city/) and same-origin through the web app's
 * /city rewrite (http://localhost:3000/city). See docs/DECISION_LOG.md D8.
 *
 * API: the browser calls same-origin /api/v1. Standalone dev/preview proxies
 * it to API_PROXY_TARGET (server-only, never exposed to the bundle); under
 * the web app the Next.js route handler does the same.
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const dataMode = (process.env.VITE_DATA_MODE ?? env.VITE_DATA_MODE)?.trim();
  const productionDeployment = process.env.VERCEL_ENV === 'production' || process.env.GROOVELI_DEPLOY_ENV === 'production';
  if (dataMode && dataMode !== 'mock' && dataMode !== 'api') throw new Error(`Invalid VITE_DATA_MODE "${dataMode}": expected "mock" or "api".`);
  if (productionDeployment && !dataMode) throw new Error('VITE_DATA_MODE must be set explicitly ("mock" or "api") for production deployments.');

  return {
    base: '/city/',
    plugins: [react(), apiProxyPlugin(process.env.API_PROXY_TARGET ?? env.API_PROXY_TARGET)],
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src'),
      },
      dedupe: ['three', '@react-three/fiber', '@react-three/drei'],
    },
    // packages/shared reads process.env.API_URL at import time; define it so the
    // shared package is browser-safe without modifying it (D3).
    define: {
      'process.env.API_URL': JSON.stringify(process.env.VITE_API_URL ?? 'http://localhost:4000/api'),
    },
    server: {
      port: 3001,
      strictPort: true,
      open: false,
      // HMR connects directly to Vite even when the page is proxied via :3000.
      hmr: { clientPort: 3001 },
    },
    preview: { port: 3001, strictPort: true },
    build: {
      target: 'es2022',
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          manualChunks: {
            three: ['three'],
            r3f: ['@react-three/fiber', '@react-three/drei'],
          },
        },
      },
    },
  };
});

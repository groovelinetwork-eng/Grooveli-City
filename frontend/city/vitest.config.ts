import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': resolve(__dirname, 'src') }, mainFields: ['module', 'jsnext:main', 'jsnext', 'main'], dedupe: ['three', '@react-three/fiber', '@react-three/drei'] },
  define: { 'process.env.API_URL': JSON.stringify('http://localhost:4000/api') },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    css: false,
    // ENG-001: fiber has no `exports` map, so Node's resolver loaded its CJS build, which
    // require()s three.cjs beside the ESM three the tests import — two Three.js instances
    // in the test runner only. Resolving fiber/drei through Vite with the `module` field
    // (as the browser builds do) shares one three module.
    server: { deps: { inline: ['@react-three/fiber', '@react-three/drei'] } },
  },
});

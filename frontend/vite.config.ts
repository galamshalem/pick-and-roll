/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { mockApi } from './mock/plugin.ts';

// The backend that /api is forwarded to. The path is kept as it is: the contract's
// server URL is /api, so the backend answers on /api/games and so on.
const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:8200';

export default defineConfig(({ mode }) => {
  // Only `npm run dev:mock` turns the mock on. It lives in the dev server, so the app
  // code and the production build never contain it.
  const useMock = mode === 'mock';
  return {
    plugins: [react(), useMock && mockApi()],
    server: {
      port: 5210,
      strictPort: true,
      proxy: useMock ? undefined : { '/api': { target: apiTarget } },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      // A zone where late games fall on the next local day, so date mistakes show up.
      env: { TZ: 'Asia/Jerusalem' },
      // The contrast test reads the real stylesheet.
      css: { include: [/index\.css/] },
      restoreMocks: true,
      unstubGlobals: true,
    },
  };
});

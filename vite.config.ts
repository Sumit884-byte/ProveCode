import { defineConfig, type ProxyOptions } from 'vite';

// LeetCode has no public API and its GraphQL endpoint does not allow
// cross-origin browser requests, so the dev/preview server proxies it.
// /api/run forwards to the local Piston code runner (npm run backend).
// Plain keys match by prefix, so the runner's are exact-match patterns:
// otherwise /api/run would also catch /api/runtimes.
const PISTON_URL = process.env.PISTON_URL ?? 'http://127.0.0.1:2000';

const apiProxy: Record<string, ProxyOptions> = {
  '/api/leetcode': {
    target: 'https://leetcode.com',
    changeOrigin: true,
    rewrite: () => '/graphql',
    headers: {
      Referer: 'https://leetcode.com/problemset/',
      Origin: 'https://leetcode.com'
    }
  },
  '^/api/run$': {
    target: PISTON_URL,
    changeOrigin: true,
    rewrite: () => '/api/v2/execute'
  },
  '^/api/runtimes$': {
    target: PISTON_URL,
    changeOrigin: true,
    rewrite: () => '/api/v2/runtimes'
  }
};

export default defineConfig({
  server: { proxy: apiProxy },
  preview: { proxy: apiProxy }
});

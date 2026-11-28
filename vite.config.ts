import { defineConfig, type ProxyOptions } from 'vite';

// LeetCode has no public API and its GraphQL endpoint does not allow
// cross-origin browser requests, so the dev/preview server proxies it.
const leetcodeProxy: Record<string, ProxyOptions> = {
  '/api/leetcode': {
    target: 'https://leetcode.com',
    changeOrigin: true,
    rewrite: () => '/graphql',
    headers: {
      Referer: 'https://leetcode.com/problemset/',
      Origin: 'https://leetcode.com'
    }
  }
};

export default defineConfig({
  server: { proxy: leetcodeProxy },
  preview: { proxy: leetcodeProxy }
});

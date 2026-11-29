import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite';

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

const DEBUG_TOKEN = 'VITE_FIREBASE_APPCHECK_DEBUG_TOKEN';

/** Fail the build if the secret App Check debug token would end up in it. */
function keepDebugTokenOut(): Plugin {
  let token = '';
  return {
    name: 'keep-debug-token-out',
    apply: 'build',
    configResolved(config) {
      token = loadEnv(config.mode, config.envDir || config.root, DEBUG_TOKEN)[DEBUG_TOKEN]?.trim() ?? '';
    },
    generateBundle(_options, bundle) {
      if (!token) return;
      for (const file of Object.values(bundle)) {
        const content = file.type === 'chunk' ? file.code : Buffer.from(file.source).toString('utf8');
        if (content.includes(token)) this.error(`${file.fileName} contains ${DEBUG_TOKEN}, which must stay secret`);
      }
    }
  };
}

export default defineConfig({
  plugins: [keepDebugTokenOut()],
  server: { proxy: apiProxy },
  preview: { proxy: apiProxy }
});

import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, normalizePath, type Plugin, type ProxyOptions } from 'vite';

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

/**
 * VITE_ values can end up in the browser, so a secret key must never be one.
 * Clerk's (and Stripe's) secret keys start with sk_test_ or sk_live_.
 */
function refuseSecretKeys(): Plugin {
  return {
    name: 'refuse-secret-keys',
    configResolved(config) {
      const secret = Object.entries(loadEnv(config.mode, config.envDir || config.root, 'VITE_'))
        .find(([, value]) => /^\s*sk_(test|live)_/.test(value));
      if (secret) throw new Error(`${secret[0]} is a secret key (sk_...), which would be public. Use the publishable key (pk_...).`);
    }
  };
}

/**
 * Files the dev server must never serve. Setting server.fs.deny replaces
 * Vite's defaults, so they're repeated here (Vite 8 defaults). Then this
 * project's own server/ directory is added, anchored to the project so that
 * dependencies with a folder named "server" still load: hidden test
 * fixtures must never reach a browser.
 */
export const PROJECT_SERVER_DIR = `${normalizePath(fileURLToPath(new URL('.', import.meta.url))).replace(/\/$/, '')}/server`;
// Vite's deny matching is case-sensitive; Windows drive letters may come either way
const serverDirVariants = /^[a-z]:/i.test(PROJECT_SERVER_DIR)
  ? [PROJECT_SERVER_DIR[0].toUpperCase(), PROJECT_SERVER_DIR[0].toLowerCase()].map(d => d + PROJECT_SERVER_DIR.slice(1))
  : [PROJECT_SERVER_DIR];
export const DEV_SERVER_DENY = [
  '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
  ...serverDirVariants.flatMap(dir => [dir, `${dir}/**`])
];
export default defineConfig({
  plugins: [keepDebugTokenOut(), refuseSecretKeys()],
  server: { proxy: apiProxy, fs: { deny: DEV_SERVER_DENY } },
  preview: { proxy: apiProxy }
});

// ============================================================================
// Firebase setup: the app, App Check and AI Logic. Everything is loaded on
// first use, and not at all without a config, so it never slows page load.
// The config values are public identifiers; App Check is what protects the
// project. The App Check debug token is a secret and is only used by
// `npm start`, never included in a build.
// ============================================================================

import type { AI } from 'firebase/ai';

// Always read import.meta.env.NAME directly. Storing import.meta.env itself
// (const env = import.meta.env) makes Vite put every VITE_ value in the
// build, including the debug token. vite.config.ts checks for that.
const CONFIG = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID
};

export interface FirebaseAI {
  sdk: typeof import('firebase/ai');
  ai: AI;
}

let loading: Promise<FirebaseAI> | null = null;

export function firebaseConfigured(): boolean {
  return Boolean(CONFIG.apiKey && CONFIG.projectId && CONFIG.appId);
}

export function loadFirebaseAI(): Promise<FirebaseAI> {
  if (!loading) {
    loading = start();
    loading.catch(() => { loading = null; }); // e.g. offline: allow another try
  }
  return loading;
}

async function start(): Promise<FirebaseAI> {
  const [{ getApps, initializeApp }, appCheck, sdk] = await Promise.all([
    import('firebase/app'), import('firebase/app-check'), import('firebase/ai')
  ]);
  const app = getApps()[0] ?? initializeApp(CONFIG);

  // App Check has to start before the first AI request
  const siteKey = import.meta.env.VITE_FIREBASE_RECAPTCHA_SITE_KEY;
  if (import.meta.env.DEV) {
    // Without a fixed token, the SDK makes one for this browser and logs it.
    // Register it under App Check > Apps > Manage debug tokens.
    (self as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      import.meta.env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN || true;
    appCheck.initializeAppCheck(app, {
      // In debug mode the provider is never asked for a token
      provider: new appCheck.CustomProvider({ getToken: () => Promise.reject(new Error('App Check is in debug mode')) }),
      isTokenAutoRefreshEnabled: false
    });
  } else if (siteKey) {
    appCheck.initializeAppCheck(app, {
      provider: new appCheck.ReCaptchaEnterpriseProvider(siteKey),
      isTokenAutoRefreshEnabled: true
    });
  } else {
    console.warn('App Check has no reCAPTCHA site key, so cloud AI requests will be refused. On-device AI still works.');
  }

  return { sdk, ai: sdk.getAI(app, { backend: new sdk.GoogleAIBackend() }) };
}

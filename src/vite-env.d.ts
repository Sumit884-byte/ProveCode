/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "browser": run JavaScript and TypeScript in the browser instead of on Piston */
  readonly VITE_RUNNER?: string;
  /** Flagsmith client-side environment key (public by design). Unset: built-in flag defaults. */
  readonly VITE_FLAGSMITH_ENVIRONMENT_KEY?: string;
  /** Flagsmith API URL for self-hosted servers, e.g. http://localhost:8000/api/v1/ */
  readonly VITE_FLAGSMITH_API_URL?: string;
  /** Self-hosted Flagsmith's events URL. Without it, a self-hosted setup sends no experiment events. */
  readonly VITE_FLAGSMITH_EVENTS_URL?: string;
  /** Clerk publishable key (pk_...), public by design. Unset: no sign-in. NEVER the secret key (sk_...). */
  readonly VITE_CLERK_PUBLISHABLE_KEY?: string;
  /** Firebase web app config (public identifiers). Unset: no AI. */
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  /** reCAPTCHA Enterprise site key for App Check, used in builds */
  readonly VITE_FIREBASE_RECAPTCHA_SITE_KEY?: string;
  /** App Check debug token: SECRET, for `npm start` only */
  readonly VITE_FIREBASE_APPCHECK_DEBUG_TOKEN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

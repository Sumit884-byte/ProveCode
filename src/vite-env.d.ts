/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Flagsmith client-side environment key (public by design). Unset: built-in flag defaults. */
  readonly VITE_FLAGSMITH_ENVIRONMENT_KEY?: string;
  /** Flagsmith API URL for self-hosted servers, e.g. http://localhost:8000/api/v1/ */
  readonly VITE_FLAGSMITH_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

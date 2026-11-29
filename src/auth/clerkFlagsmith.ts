// ============================================================================
// Clerk <-> Flagsmith bridge
//
// When a Clerk user is signed in, we:
//   1. Re-identify Flagsmith with the Clerk user ID (overrides the anonymous id)
//   2. Sync proven/attempted counts as Flagsmith traits
//   3. Merge any guest localStorage progress into the now-identified session
//
// When no Clerk user is present, the anonymous learner ID from
// src/learner/identity.ts is used as usual and localStorage mode is seamless.
// ============================================================================

import type { Clerk } from '@clerk/clerk-js';
import flagsmith from '@flagsmith/flagsmith';
import { progressStats, progressStatus, recordProgress, onProgressChange } from '../learner/progress';
import { loadSubmissions } from '../learner/submissions';
import type { Traits } from '../flags';

const ENVIRONMENT_KEY: string | undefined =
  (import.meta as any).env?.VITE_FLAGSMITH_ENVIRONMENT_KEY || undefined;

// Key under which we store the Clerk user id last seen, to detect sign-in
const LAST_CLERK_ID_KEY = 'provecode.lastClerkId';

function readLastClerkId(): string | null {
  try { return localStorage.getItem(LAST_CLERK_ID_KEY); } catch { return null; }
}

function writeLastClerkId(id: string): void {
  try { localStorage.setItem(LAST_CLERK_ID_KEY, id); } catch { /* ignore */ }
}

/** Build Flagsmith traits from local progress + language. */
function buildTraits(language: string): Traits {
  const stats = progressStats();
  return {
    proven_count: stats.proven,
    attempted_count: stats.attempted,
    preferred_language: language,
  };
}

/**
 * Load all proven problem slugs from localStorage (progress store).
 * Used to build the proof-badge text.
 */
export function provenSlugs(): string[] {
  try {
    const raw = localStorage.getItem('provecode.progress.v1');
    if (!raw) return [];
    const data: Record<string, { status: string }> = JSON.parse(raw);
    return Object.entries(data)
      .filter(([, v]) => v.status === 'proven')
      .map(([slug]) => slug);
  } catch { return []; }
}

/**
 * Wire a Clerk instance into Flagsmith.
 *
 * Call this once after both Clerk and Flagsmith have been initialised.
 * Re-runs automatically on each Clerk state change (sign-in / sign-out).
 *
 * @param clerk      - The loaded Clerk instance
 * @param language   - The current preferred language (for traits)
 */
export function bindClerkToFlagsmith(clerk: Clerk, language: string): void {
  if (!ENVIRONMENT_KEY) return; // No Flagsmith key — nothing to identify

  async function syncUser(): Promise<void> {
    const clerkId = clerk.user?.id ?? null;

    if (!clerkId) {
      // Signed out: Flagsmith stays with the anonymous id already set at boot.
      return;
    }

    // First time we see this Clerk ID after sign-in?
    const lastId = readLastClerkId();
    const isFirstSignIn = lastId !== clerkId;

    // Switch Flagsmith to the Clerk identity
    try {
      await flagsmith.identify(clerkId, buildTraits(language));
      writeLastClerkId(clerkId);
    } catch (err) {
      console.warn('Flagsmith identify failed:', (err as Error).message);
    }

    // On first sign-in in this browser, merge guest progress into the identified session
    if (isFirstSignIn) {
      mergeGuestProgress();
    }
  }

  // Sync on every Clerk auth state change
  clerk.addListener(() => { syncUser().catch(console.warn); });

  // Sync on progress changes so traits stay accurate
  onProgressChange(() => {
    if (!clerk.user?.id) return;
    flagsmith.setTraits(buildTraits(language)).catch(console.warn);
  });

  // Initial sync
  syncUser().catch(console.warn);
}

/**
 * Merge guest localStorage progress into the signed-in session.
 * Since both guest and signed-in progress live in the same localStorage,
 * this is effectively a no-op data-wise, but we push updated trait counts
 * to Flagsmith so segment targeting immediately reflects the full history.
 */
function mergeGuestProgress(): void {
  // All progress is already in localStorage — just ensure Flagsmith traits reflect it
  const stats = progressStats();
  flagsmith.setTraits({
    proven_count: stats.proven,
    attempted_count: stats.attempted,
  }).catch(console.warn);
}

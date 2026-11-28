// ============================================================================
// Anonymous learner identity, stable across visits in this browser. Used for
// telemetry and as the Flagsmith identity, so a learner stays in the same
// rollout bucket and segments can target them by their traits.
// ============================================================================

import { progressStats } from "./progress";
import type { Traits } from "../flags";

const STORAGE_KEY = "provecode.learnerId";

export function learnerId(): string {
  try {
    let id = localStorage.getItem(STORAGE_KEY);
    if (!id) {
      id = `learner_${crypto.randomUUID()}`;
      localStorage.setItem(STORAGE_KEY, id);
    }
    return id;
  } catch {
    return `learner_${Math.random().toString(36).slice(2)}`; // storage disabled
  }
}

/** Traits for Flagsmith segments, e.g. "proven_count >= 5". */
export function learnerTraits(language: string): Traits {
  const stats = progressStats();
  return {
    proven_count: stats.proven,
    attempted_count: stats.attempted,
    preferred_language: language
  };
}

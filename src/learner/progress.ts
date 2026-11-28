// ============================================================================
// Learner progress, kept in localStorage (no accounts yet)
// A problem is "attempted" once submitted and "proven" once the learner
// passes its Bug Hunt or Boss Round. Proven never downgrades.
// ============================================================================

import type { Difficulty } from "../leetcode/api";

export type ProgressStatus = "attempted" | "proven";

export interface ProgressEntry {
  title: string;
  difficulty: Difficulty;
  status: ProgressStatus;
  updatedAt: number;
}

export interface ProgressStats {
  proven: number;
  attempted: number; // attempted but not yet proven
  byDifficulty: Record<Difficulty, number>; // proven per difficulty
}

const STORAGE_KEY = "provecode.progress.v1";
const listeners = new Set<() => void>();

function load(): Record<string, ProgressEntry> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function save(data: Record<string, ProgressEntry>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    /* storage full or disabled: progress just won't persist */
  }
  listeners.forEach(fn => fn());
}

/** Record progress for a problem, keyed by its slug. */
export function recordProgress(slug: string, title: string, difficulty: Difficulty, status: ProgressStatus): void {
  const data = load();
  if (data[slug]?.status === "proven" && status === "attempted") return;
  data[slug] = { title, difficulty, status, updatedAt: Date.now() };
  save(data);
}

export function progressStatus(slug: string): ProgressStatus | null {
  return load()[slug]?.status ?? null;
}

export function progressStats(): ProgressStats {
  const stats: ProgressStats = { proven: 0, attempted: 0, byDifficulty: { Easy: 0, Medium: 0, Hard: 0 } };
  for (const entry of Object.values(load())) {
    if (entry.status === "proven") {
      stats.proven++;
      stats.byDifficulty[entry.difficulty]++;
    } else {
      stats.attempted++;
    }
  }
  return stats;
}

/** Subscribe to progress changes (this tab and other tabs). Returns an unsubscribe function. */
export function onProgressChange(fn: () => void): () => void {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => { if (e.key === STORAGE_KEY) fn(); };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

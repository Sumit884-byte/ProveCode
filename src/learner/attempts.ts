// ============================================================================
// Attempts for the analytics page, kept only in this browser: one per accepted
// submission, with its challenge result and how the code was entered.
// Only counts are stored, never pasted text. These signals can't show who or
// what wrote the code, so they only ever suggest a review. They don't affect
// grading.
// ============================================================================

import type { BugRuleType, SupportedLanguage } from "../contracts";

/** How the current code for one problem and language was entered. */
export interface Effort {
  typedChars: number;
  pastedChars: number;
  tabSwitches: number;
}

export interface Attempt extends Effort {
  id: string;
  at: number;
  slug: string;
  title: string;
  language: SupportedLanguage;
  challenge: "Bug Hunt" | "Boss Round" | null;
  rule: BugRuleType | null;
  /** "unfinished": no challenge was available, or it was left or skipped */
  result: "proven" | "not_yet" | "unfinished";
}

const ATTEMPTS_KEY = "provecode.attempts.v1";
const EFFORT_PREFIX = "provecode.effort.v1:";
const LIMIT = 2000;

const effortKey = (slug: string, language: SupportedLanguage) => `${EFFORT_PREFIX}${slug}:${language}`;
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

function read(key: string): any {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or disabled: analytics just won't include this */
  }
}

export function loadEffort(slug: string, language: SupportedLanguage): Effort {
  const saved = read(effortKey(slug, language));
  return {
    typedChars: count(saved?.typedChars),
    pastedChars: count(saved?.pastedChars),
    tabSwitches: count(saved?.tabSwitches)
  };
}

/** Save the counts (null clears them, e.g. after a reset to the starter code). */
export function saveEffort(slug: string, language: SupportedLanguage, effort: Effort | null): void {
  write(effortKey(slug, language), effort);
}

/** Oldest first. */
export function loadAttempts(): Attempt[] {
  const saved = read(ATTEMPTS_KEY);
  return Array.isArray(saved)
    ? saved.filter(a => a && typeof a.id === "string" && typeof a.title === "string" && Number.isFinite(a.at))
        .map(a => ({ ...a, typedChars: count(a.typedChars), pastedChars: count(a.pastedChars), tabSwitches: count(a.tabSwitches) }))
    : [];
}

/** Add an attempt and return its id, for updateAttempt. */
export function addAttempt(attempt: Omit<Attempt, "id" | "at" | "challenge" | "rule" | "result">): string {
  const id = crypto.randomUUID();
  const entry: Attempt = { ...attempt, id, at: Date.now(), challenge: null, rule: null, result: "unfinished" };
  write(ATTEMPTS_KEY, [...loadAttempts(), entry].slice(-LIMIT));
  return id;
}

export function updateAttempt(id: string, changes: Partial<Pick<Attempt, "challenge" | "rule" | "result">>): void {
  write(ATTEMPTS_KEY, loadAttempts().map(a => (a.id === id ? { ...a, ...changes } : a)));
}

/** Delete all attempts and counts. Progress, code and submissions are kept. */
export function clearAnalytics(): void {
  write(ATTEMPTS_KEY, null);
  try {
    Object.keys(localStorage).filter(key => key.startsWith(EFFORT_PREFIX)).forEach(key => localStorage.removeItem(key));
  } catch {
    /* storage disabled: there's nothing to clear */
  }
}

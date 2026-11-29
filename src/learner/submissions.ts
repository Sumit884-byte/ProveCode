// ============================================================================
// Submission history per problem, kept in localStorage (no accounts yet).
// Entries are never edited, only added; the oldest are dropped past the limit.
// ============================================================================

import type { SupportedLanguage } from "../contracts";

export interface Submission {
  at: number;
  /** "Tests", "Bug Hunt" or "Boss Round" */
  kind: string;
  verdict: string;
  passed: boolean;
  language: SupportedLanguage;
  /** The learner's own code, never the version with the injected bug */
  code: string;
}

const PREFIX = "provecode.submissions.v1:";
const LIMIT = 20;

/** Newest first. */
export function loadSubmissions(slug: string): Submission[] {
  try {
    const list = JSON.parse(localStorage.getItem(PREFIX + slug) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Add an entry. False if it couldn't be saved. */
export function recordSubmission(slug: string, submission: Submission): boolean {
  try {
    localStorage.setItem(PREFIX + slug, JSON.stringify([submission, ...loadSubmissions(slug)].slice(0, LIMIT)));
    return true;
  } catch {
    return false; // storage full or disabled
  }
}

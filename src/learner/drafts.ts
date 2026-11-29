// ============================================================================
// Local drafts: the learner's code per problem and language, the last
// language used, and custom testcases per problem. Each draft has its own
// localStorage key, so saving on every edit stays cheap.
// ============================================================================

import type { SupportedLanguage } from "../contracts";

const DRAFT_PREFIX = "provecode.draft.v1:";
const CASES_PREFIX = "provecode.cases.v1:";
const LANGUAGE_KEY = "provecode.language";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Store a value, or remove it when null. False if it couldn't be saved. */
function write(key: string, value: string | null): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch {
    return false; // storage full or disabled
  }
}

export const loadDraft = (slug: string, language: SupportedLanguage): string | null =>
  read(`${DRAFT_PREFIX}${slug}:${language}`);

/** Save a draft (null removes it). False if it couldn't be saved. */
export const saveDraft = (slug: string, language: SupportedLanguage, code: string | null): boolean =>
  write(`${DRAFT_PREFIX}${slug}:${language}`, code);

export const loadLanguage = (): string | null => read(LANGUAGE_KEY);
export const saveLanguage = (language: SupportedLanguage): boolean => write(LANGUAGE_KEY, language);

/** Custom testcases: one raw value per parameter, per case. */
export function loadCustomCases(slug: string): string[][] {
  try {
    const cases = JSON.parse(read(CASES_PREFIX + slug) ?? "[]");
    return Array.isArray(cases)
      ? cases.filter(c => Array.isArray(c) && c.every(value => typeof value === "string"))
      : [];
  } catch {
    return [];
  }
}

export const saveCustomCases = (slug: string, cases: string[][]): boolean =>
  write(CASES_PREFIX + slug, cases.length ? JSON.stringify(cases) : null);

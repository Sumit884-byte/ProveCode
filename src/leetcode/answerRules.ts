// ============================================================================
// How strictly to compare answers, read from a problem's description.
// LeetCode uses custom judges for these problems but doesn't publish them, so
// anything that can't be checked for sure is reported as such, not as wrong.
// ============================================================================

export interface AnswerRules {
  /** "rows": top-level items in any order. "nested": items inside each row too. */
  order: "strict" | "rows" | "nested";
  /** Several different answers are right, and the examples only show some. */
  severalAnswers: boolean;
  /** Per example: other answers its explanation says are accepted. */
  alternatives: string[][];
}

// Rows of these are sets or groups, so their inner order doesn't matter
// either. Everywhere else it does (e.g. in permutations).
const UNORDERED_ROWS = new Set([
  "3sum", "4sum", "subsets", "subsets-ii", "combinations", "combination-sum", "combination-sum-ii",
  "combination-sum-iii", "group-anagrams", "factor-combinations", "find-duplicate-file-in-system",
  "group-shifted-strings", "critical-connections-in-a-network"
]);

/**
 * @param text the description as plain text
 * @param returnType undefined for design problems, whose outputs are always in order
 */
export function answerRules(slug: string, text: string, returnType: string | undefined): AnswerRules {
  const flat = text.replace(/\s+/g, " ");
  const anyOrder = /\b(return|returned|answer|output|result|solution)\b[^.]{0,80}\bin any order\b/i.test(flat)
    || /\border of the (output|answer|result)\b[^.]{0,60}\bdoes(n't| not) matter\b/i.test(flat);
  const severalAnswers = returnType !== "boolean" && (
    /\breturn\b[^.]{0,40}\bany (of|one|valid|such|possible|array|string|solution|answer)\b/i.test(flat)
    || /\balso (be )?(a |an )?(valid|accepted|correct)\b/i.test(flat));

  const alternatives = text.split(/\bExample \d+:/).slice(1).map(example =>
    Array.from(example.matchAll(/(\[[^\n]*?\]|"[^"\n]*"|-?\d+(?:\.\d+)?) is also (?:a |an )?(?:valid|accepted|correct)/g), m => m[1]));

  return {
    order: !anyOrder || !returnType ? "strict" : UNORDERED_ROWS.has(slug) ? "nested" : "rows",
    severalAnswers,
    alternatives
  };
}

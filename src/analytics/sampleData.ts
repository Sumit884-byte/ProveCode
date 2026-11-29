// ============================================================================
// Made-up attempts, to show what a full dashboard looks like. The page always
// labels them as sample data, and they're never mixed with real attempts or
// saved.
// ============================================================================

import type { BugRuleType } from "../contracts";
import type { Attempt } from "../learner/attempts";

const PROBLEMS = [
  "Sample: Binary Lookup", "Sample: Balanced Brackets", "Sample: Best Run of Numbers", "Sample: Join Time Ranges",
  "Sample: Reverse a Chain", "Sample: Count the Islands", "Sample: Staircase Paths", "Sample: Shortest Window"
];
const RULES: BugRuleType[] = ["OFF_BY_ONE", "OPERATOR_FLIP", "RETURN_TAMPER", "LOOP_INIT_SHIFT", "BOUNDARY_NEGATION"];

/** About four years of attempts up to now. The same every time on a given day. */
export function sampleAttempts(now = new Date()): Attempt[] {
  let seed = 42;
  const random = () => { // Park-Miller: small and repeatable
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)];

  const firstYear = now.getFullYear() - 3;
  const months = 3 * 12 + now.getMonth() + 1;
  const attempts: Attempt[] = [];
  for (let m = 0; m < months; m++) {
    const progress = m / (months - 1); // signals get rarer over time
    const size = 8 + Math.floor(random() * 8);
    for (let i = 0; i < size; i++) {
      const at = new Date(firstYear, m, 1 + Math.floor(random() * 28), 9 + Math.floor(random() * 10), Math.floor(random() * 60)).getTime();
      const pasted = random() < 0.36 - 0.22 * progress;
      const leftTab = random() < 0.3 - 0.18 * progress;
      const provenChance = (pasted || leftTab ? 0.3 : 0.62) + 0.22 * progress;
      const roll = random();
      const boss = random() < 0.2;
      const entered = 180 + Math.floor(random() * 500);
      const share = pasted ? 0.65 + random() * 0.33 : random() * 0.3;
      const pastedChars = Math.round(entered * share);
      const title = pick(PROBLEMS), language = pick<Attempt["language"]>(["typescript", "python", "javascript"]), rule = pick(RULES);
      if (at > now.getTime()) continue;
      attempts.push({
        id: `sample-${m}-${i}`, at, slug: "", title, language,
        typedChars: entered - pastedChars, pastedChars,
        tabSwitches: leftTab ? 2 + Math.floor(random() * 4) : random() < 0.3 ? 1 : 0,
        challenge: boss ? "Boss Round" : "Bug Hunt",
        rule: boss ? null : rule,
        result: roll < provenChance ? "proven" : roll < 0.95 ? "not_yet" : "unfinished"
      });
    }
  }
  return attempts;
}

// ============================================================================
// Every number on the analytics page, worked out from a list of attempts.
// Each attempt is in exactly one group, so the cards, charts and table agree.
// ============================================================================

import type { Attempt } from "../learner/attempts";

export const PASTE_LIMIT = 0.6; // share of the entered characters
export const TAB_LIMIT = 2;

export type Group = "independent" | "review" | "practicing";
export type Period = "monthly" | "yearly";
export type Counts = Record<Group, number>;

export interface Bucket {
  label: string;
  /** Unambiguous name, for tooltips and the table */
  name: string;
  counts: Counts;
  total: number;
}

export interface Summary {
  attempts: Attempt[]; // in this period, newest first
  counts: Counts;
  buckets: Bucket[];
  mostlyPasted: number;
  leftTab: number;
  notYet: number;
  /** Worth-a-review attempts that finished their challenge, and how many were Not Yet */
  reviewedFinished: number;
  reviewedNotYet: number;
  /** Change in the share that's proven with no signals, first to latest bucket with attempts */
  growth: { points: number; from: string; to: string } | null;
}

/** Share of the entered characters that were pasted; null if nothing was recorded. */
export function pasteShare(attempt: Attempt): number | null {
  const entered = attempt.typedChars + attempt.pastedChars;
  return entered ? attempt.pastedChars / entered : null;
}

export const isMostlyPasted = (a: Attempt) => (pasteShare(a) ?? 0) >= PASTE_LIMIT;
export const leftTabOften = (a: Attempt) => a.tabSwitches >= TAB_LIMIT;

export function groupOf(attempt: Attempt): Group {
  if (isMostlyPasted(attempt) || leftTabOften(attempt)) return "review";
  return attempt.result === "proven" ? "independent" : "practicing";
}

/** A whole percentage; null when there's nothing to divide by. */
export function percent(part: number, whole: number): number | null {
  return whole ? Math.round((part / whole) * 100) : null;
}

function count(attempts: Attempt[]): Counts {
  const counts: Counts = { independent: 0, review: 0, practicing: 0 };
  for (const attempt of attempts) counts[groupOf(attempt)]++;
  return counts;
}

/** Monthly: this year up to this month. Yearly: every year from the first attempt. */
export function summarize(all: Attempt[], period: Period, now = new Date()): Summary {
  const year = now.getFullYear();
  const yearOf = (a: Attempt) => new Date(a.at).getFullYear();
  const attempts = all
    .filter(a => a.at <= now.getTime() && (period === "yearly" || yearOf(a) === year))
    .sort((a, b) => b.at - a.at);

  const bucket = (label: string, name: string, inBucket: Attempt[]): Bucket =>
    ({ label, name, counts: count(inBucket), total: inBucket.length });
  let buckets: Bucket[];
  if (period === "monthly") {
    buckets = Array.from({ length: now.getMonth() + 1 }, (_, month) => {
      const date = new Date(year, month, 1);
      return bucket(
        date.toLocaleDateString(undefined, { month: "short" }),
        date.toLocaleDateString(undefined, { month: "long", year: "numeric" }),
        attempts.filter(a => new Date(a.at).getMonth() === month));
    });
  } else {
    const first = attempts.reduce((min, a) => Math.min(min, yearOf(a)), year);
    buckets = Array.from({ length: year - first + 1 }, (_, i) => {
      const name = String(first + i);
      return bucket(name, name, attempts.filter(a => yearOf(a) === first + i));
    });
  }

  const active = buckets.filter(b => b.total > 0);
  const first = active[0], last = active[active.length - 1];
  const finished = attempts.filter(a => groupOf(a) === "review" && a.result !== "unfinished");
  return {
    attempts,
    buckets,
    counts: count(attempts),
    mostlyPasted: attempts.filter(isMostlyPasted).length,
    leftTab: attempts.filter(leftTabOften).length,
    notYet: attempts.filter(a => a.result === "not_yet").length,
    reviewedFinished: finished.length,
    reviewedNotYet: finished.filter(a => a.result === "not_yet").length,
    growth: active.length < 2 ? null : {
      points: percent(last.counts.independent, last.total)! - percent(first.counts.independent, first.total)!,
      from: first.name,
      to: last.name
    }
  };
}

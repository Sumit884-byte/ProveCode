// ============================================================================
// Public test suite for the demo problem "Find Maximum in Array"
// (DEMO_PROBLEM, id prob-001). Hidden cases are NOT here: they live in the
// server's fixtures directory (see docs/roadmap/phase-1-verification.md) and
// must only be loaded server-side. A test fails if anything in src/ refers
// to that directory.
//
// Expected outputs were worked out by hand from the problem definition
// (the largest element), not by running any solution.
// ============================================================================

import type { SuiteCase, TestSuite } from "../suite";

/** 10,000 values in [-500, 499], then the maximum 999999 as the very last element. */
function largeMaxLast(): number[] {
  const values = Array.from({ length: 9_999 }, (_, i) => (i % 1000) - 500);
  values.push(999_999);
  return values;
}

/** 10,000 values: the maximum first, then a strictly smaller repeating pattern. */
function largeMaxFirst(): number[] {
  return [1_000_000, ...Array.from({ length: 9_999 }, (_, i) => -(i % 977))];
}

const pub = (id: string, kind: SuiteCase["kind"], arr: number[] | string, expectedOutput: string, note: string): SuiteCase => ({
  id, kind, visibility: "public", args: [typeof arr === "string" ? arr : JSON.stringify(arr)], expectedOutput, note
});

export const FIND_MAX_SUITE: TestSuite = {
  problemId: "prob-001",
  constraints: "1 <= arr.length <= 10^5; -2^31 <= arr[i] <= 2^31 - 1 (an empty array isn't a valid input)",
  cases: [
    // The problem's own examples, exactly as in DEMO_PROBLEM
    pub("tc-1", "example", "[1, 5, 3, 9, 2]", "9", "example"),
    pub("tc-2", "example", "[-3, -1, -7, -2]", "-1", "example: all negative"),
    pub("tc-3", "example", "[42]", "42", "example: one element"),
    // Edge cases
    pub("edge-dupes", "edge", [4, 4, 4], "4", "every element equal"),
    pub("edge-first", "edge", [9, 1, 2], "9", "maximum is the first element"),
    pub("edge-negative", "edge", [-5, -2, -9], "-2", "all negative: starting max at 0 is wrong"),
    pub("edge-zero", "edge", [0, -1, -2], "0", "maximum is zero"),
    // Boundaries
    pub("bound-int-range", "boundary", [2147483647, -2147483648, 0], "2147483647", "32-bit extremes"),
    pub("bound-large-last", "boundary", largeMaxLast(), "999999", "10,000 elements, maximum last"),
    pub("bound-large-first", "boundary", largeMaxFirst(), "1000000", "10,000 elements, maximum first"),
    // Regressions: inputs that caught wrong solutions which passed every example
    pub("reg-skip-last", "regression", [1, 2, 9], "9", "a loop that stops before the last element passes all examples")
  ]
};

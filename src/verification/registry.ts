// ============================================================================
// Which public test suite Submit uses for a problem. Public cases only:
// hidden cases are never available in the browser (see suite.ts). Problems
// without an authored suite fall back to their examples.
// ============================================================================

import type { TestCase } from "../contracts";
import { publicCases, type TestKind, type TestSuite } from "./suite";
import { FIND_MAX_SUITE } from "./suites/findMax";

const PUBLIC_SUITES: Record<string, TestSuite> = {
  [FIND_MAX_SUITE.problemId]: FIND_MAX_SUITE
};

/** What Submit runs: never more than the public suite, so the scope is at most PUBLIC_SUITE. */
export interface SubmissionCases {
  testCases: TestCase[];
  caseArgs: string[][];
  /** Name of each case for the result panel ("Case 1", "Edge 1", ...) */
  labels: string[];
  scope: "EXAMPLES_ONLY" | "PUBLIC_SUITE";
}

const KIND_LABELS: Record<TestKind, string> = {
  example: "Case", edge: "Edge", boundary: "Boundary", regression: "Regression", hidden: "Hidden"
};

export function publicSuiteFor(problemId: string): TestSuite | null {
  return PUBLIC_SUITES[problemId] ?? null;
}

/**
 * The cases Submit should run for a problem: its public suite when one is
 * authored and its examples match the problem's, otherwise the examples.
 */
export function submissionCases(problemId: string, examples: { testCases: TestCase[]; caseArgs: string[][] }): SubmissionCases {
  const exampleOnly: SubmissionCases = {
    testCases: examples.testCases,
    caseArgs: examples.caseArgs,
    labels: examples.testCases.map((_, i) => `Case ${i + 1}`),
    scope: "EXAMPLES_ONLY"
  };
  const suite = publicSuiteFor(problemId);
  if (!suite) return exampleOnly;
  // Only trust the suite while its examples are exactly the problem's
  const suiteExamples = publicCases(suite, ["example"]);
  if (JSON.stringify(suiteExamples.testCases) !== JSON.stringify(examples.testCases)
    || JSON.stringify(suiteExamples.caseArgs) !== JSON.stringify(examples.caseArgs)) {
    return exampleOnly;
  }
  // Small cases first: the first failing case is the one a Bug Hunt shows,
  // so large boundary inputs are only shown when nothing smaller fails
  const cases = suite.cases
    .filter(c => c.visibility === "public")
    .map((c, i) => ({ c, i }))
    .sort((a, b) => RUN_ORDER.indexOf(a.c.kind) - RUN_ORDER.indexOf(b.c.kind) || a.i - b.i)
    .map(({ c }) => c);
  const counters: Partial<Record<TestKind, number>> = {};
  return {
    testCases: cases.map(c => ({ id: c.id, input: c.args.join("\n"), expectedOutput: c.expectedOutput })),
    caseArgs: cases.map(c => [...c.args]),
    labels: cases.map(c => `${KIND_LABELS[c.kind]} ${(counters[c.kind] = (counters[c.kind] ?? 0) + 1)}`),
    scope: cases.some(c => c.kind !== "example") ? "PUBLIC_SUITE" : "EXAMPLES_ONLY"
  };
}

const RUN_ORDER: TestKind[] = ["example", "edge", "regression", "boundary"];

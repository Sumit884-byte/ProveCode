// ============================================================================
// Structured test suites and honest verification scope (roadmap Phase 1).
//
// A suite has public cases (examples plus edge, boundary and regression
// cases, which the learner may see) and hidden cases, which must stay on a
// trusted server. Hidden cases never enter this repository's client code:
// real ones live outside the repository (see the README in the server's
// fixtures directory), and the security tests check that nothing in src/
// refers to them.
//
// THIS IS NOT A SECURITY BOUNDARY. verifySuite runs wherever it's called,
// including in a learner's browser, where every input and result can be
// changed. `trustedRunner` is a display gate only: it lets the caller DECLARE
// that it is the trusted server so the result may be labelled ACCEPTED. It
// authenticates nothing. Real trust needs the Phase 3 server (docs/roadmap).
// ============================================================================

import type { TestCase } from "../contracts";
import type { RunResult } from "../runner/run";

export type TestKind = "example" | "edge" | "boundary" | "regression" | "hidden";
export type PublicKind = Exclude<TestKind, "hidden">;
export type TestVisibility = "public" | "hidden";

export interface SuiteCase {
  id: string;
  kind: TestKind;
  visibility: TestVisibility;
  /** One JSON value per parameter, as the harness expects (like ProblemDetail.caseArgs) */
  args: string[];
  expectedOutput: string;
  /** Why the case exists, e.g. "maximum is the last element" */
  note: string;
}

export interface TestSuite {
  problemId: string;
  /** The input constraints the cases were written for */
  constraints: string;
  cases: SuiteCase[];
}

/** What was actually checked. */
export type VerificationScope =
  | "EXAMPLES_ONLY" // only the problem's examples
  | "PUBLIC_SUITE"  // examples plus public edge/boundary/regression cases
  | "FULL_SUITE";   // public and hidden cases

/**
 * Who says the run is trustworthy. DECLARED_TRUSTED only records that the
 * caller enabled the trustedRunner option; it is not verified or authenticated.
 */
export type VerificationTrust = "LOCAL_UNTRUSTED" | "DECLARED_TRUSTED";

export type SuiteStatus =
  | "ACCEPTED"        // FULL_SUITE passed, and the caller declared itself the trusted runner
  | "PASSED_LOCAL"    // FULL_SUITE passed in a local, untrusted check: not acceptance
  | "PASSED_PARTIAL"  // every case that ran passed, but hidden cases didn't run
  | "FAILED_HIDDEN"   // public cases passed; at least one hidden case didn't (no details, by design)
  | "WRONG_ANSWER"    // a public case failed
  | "RUNTIME_ERROR"   // a public case (or the whole program) crashed
  | "TIMEOUT"         // public run timed out
  | "OUTPUT_LIMIT"    // public run printed too much
  | "COMPILE_ERROR"
  | "UNVERIFIABLE"    // ran, but outputs couldn't be checked
  | "INFRASTRUCTURE_ERROR";

/** A public case's result, with its details. */
export interface PublicCaseOutcome {
  id: string;
  kind: PublicKind;
  visibility: "public";
  passed: false;
  input: string;
  expectedOutput: string;
  actualOutput: string;
}

/** A hidden failure: nothing about which case, how, or with what data. */
export interface HiddenFailure {
  visibility: "hidden";
}

export interface KindCount { run: number; passed: number }

/**
 * Safe to show the learner: it never contains hidden test ids, counts,
 * partial pass totals, inputs, outputs, failure categories or messages.
 */
export interface SuiteVerdict {
  status: SuiteStatus;
  scope: VerificationScope;
  trust: VerificationTrust;
  /** Public cases only */
  counts: Record<PublicKind, KindCount>;
  /** null: hidden cases didn't run (or the runner failed before deciding) */
  hidden: { allPassed: boolean | null };
  /** The first failing public case, or a bare hidden marker */
  failing: PublicCaseOutcome | HiddenFailure | null;
  /** Compile error, or a public case's error. Never anything from a hidden run. */
  message: string | null;
}

/** Runs code on the given cases: runTests() bound to the code and problem metadata. */
export type SuiteRunner = (caseArgs: string[][], testCases: TestCase[]) => Promise<RunResult>;

const PUBLIC_KINDS: PublicKind[] = ["example", "edge", "boundary", "regression"];

/** Problems with the suite itself; empty when it's usable. */
export function validateSuite(suite: TestSuite): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const c of suite.cases) {
    if (ids.has(c.id)) problems.push(`Duplicate case id ${c.id}`);
    ids.add(c.id);
    if ((c.kind === "hidden") !== (c.visibility === "hidden")) problems.push(`${c.id}: kind "hidden" and visibility "hidden" must go together`);
    if (c.args.length === 0) problems.push(`${c.id}: no arguments`);
    if (c.expectedOutput.trim() === "") problems.push(`${c.id}: no expected output`);
    for (const arg of c.args) {
      try { JSON.parse(arg); } catch { problems.push(`${c.id}: argument isn't JSON: ${arg.slice(0, 40)}`); }
    }
  }
  if (!suite.cases.some(c => c.kind === "example")) problems.push("The suite has no examples");
  return problems;
}

/** Add hidden cases (loaded on the server) to a public suite. */
export function withHiddenCases(suite: TestSuite, hidden: SuiteCase[]): TestSuite {
  return { ...suite, cases: [...suite.cases.filter(c => c.visibility === "public"), ...hidden] };
}

function toTestCase(c: SuiteCase): TestCase {
  return { id: c.id, input: c.args.join("\n"), expectedOutput: c.expectedOutput };
}

/** The cases the browser may see and run, in the shape runTests() and the Bug Hunt engine take. */
export function publicCases(suite: TestSuite, kinds: TestKind[] = PUBLIC_KINDS):
  { testCases: TestCase[]; caseArgs: string[][] } {
  const cases = suite.cases.filter(c => c.visibility === "public" && kinds.includes(c.kind));
  return { testCases: cases.map(toTestCase), caseArgs: cases.map(c => [...c.args]) };
}

export interface VerifyOptions {
  /** Public kinds to run (default: all public kinds) */
  publicKinds?: TestKind[];
  /** Also run hidden cases (the caller must have them, which the browser never should) */
  includeHidden?: boolean;
  /**
   * DISPLAY GATE ONLY, NOT AUTHENTICATION. Declares that the caller is the
   * trusted server, which allows the ACCEPTED label. Anyone can pass it, so
   * nothing may treat a verdict as trustworthy because of it. Browser code
   * in src/ must never enable it (a security test checks this).
   */
  trustedRunner?: boolean;
}

type GroupResult =
  | { ok: true }
  | { ok: false; status: SuiteStatus; failing: PublicCaseOutcome | null; message: string | null };

/** Run and judge the public cases, keeping their details. */
async function runPublic(cases: SuiteCase[], run: SuiteRunner, counts: Record<PublicKind, KindCount>): Promise<GroupResult> {
  let result: RunResult;
  try {
    result = await run(cases.map(c => [...c.args]), cases.map(toTestCase));
  } catch {
    return { ok: false, status: "INFRASTRUCTURE_ERROR", failing: null, message: "The code runner failed." };
  }
  const fail = (status: SuiteStatus, message: string | null = null, failing: PublicCaseOutcome | null = null): GroupResult =>
    ({ ok: false, status, failing, message });

  switch (result.verdict) {
    case "Compile Error": return fail("COMPILE_ERROR", result.message);
    case "Time Limit Exceeded": return fail("TIMEOUT");
    case "Output Limit Exceeded": return fail("OUTPUT_LIMIT");
    case "Runner Unavailable": return fail("INFRASTRUCTURE_ERROR", "The code runner is unavailable.");
    case "Not Supported": return fail("UNVERIFIABLE", result.message);
    default: break;
  }
  if (result.verdict === "Runtime Error" && result.cases.length === 0) return fail("RUNTIME_ERROR", result.message);
  if (result.cases.length !== cases.length) return fail("INFRASTRUCTURE_ERROR", "The runner returned results for the wrong number of cases.");

  cases.forEach((c, i) => {
    const kind = c.kind as PublicKind;
    counts[kind].run++;
    if (result.cases[i].passed === true) counts[kind].passed++;
  });
  const index = result.cases.findIndex(r => r.passed === false);
  if (index >= 0) {
    const c = cases[index], r = result.cases[index];
    return fail(r.error != null ? "RUNTIME_ERROR" : "WRONG_ANSWER", r.error, {
      id: c.id, kind: c.kind as PublicKind, visibility: "public", passed: false,
      input: c.args.join("\n"), expectedOutput: c.expectedOutput,
      actualOutput: r.error != null ? r.error.split("\n")[0] : (r.output ?? "null")
    });
  }
  if (result.cases.some(r => r.passed !== true)) return fail("UNVERIFIABLE", "Some outputs couldn't be checked.");
  return { ok: true };
}

/**
 * Run the hidden cases, keeping nothing but whether they all passed. Any
 * failure, whatever its kind, is the same answer: a learner must not be able
 * to tell a wrong answer from a crash or a timeout, or which case it was.
 */
async function runHidden(cases: SuiteCase[], run: SuiteRunner): Promise<"PASSED" | "FAILED" | "INFRASTRUCTURE_ERROR"> {
  let result: RunResult;
  try {
    result = await run(cases.map(c => [...c.args]), cases.map(toTestCase));
  } catch {
    return "INFRASTRUCTURE_ERROR";
  }
  if (result.verdict === "Runner Unavailable") return "INFRASTRUCTURE_ERROR";
  const allPassed = result.verdict === "Accepted"
    && result.cases.length === cases.length && result.cases.every(r => r.passed === true);
  return allPassed ? "PASSED" : "FAILED";
}

/**
 * Run a solution on a suite and judge it. Public cases run first, in their
 * own execution; hidden cases (only with includeHidden) run in a second,
 * separate execution, and only "all passed or not" is kept from them.
 */
export async function verifySuite(suite: TestSuite, run: SuiteRunner, options: VerifyOptions = {}): Promise<SuiteVerdict> {
  const publicKinds = options.publicKinds ?? PUBLIC_KINDS;
  const trust: VerificationTrust = options.trustedRunner === true ? "DECLARED_TRUSTED" : "LOCAL_UNTRUSTED";
  const pub = suite.cases.filter(c => c.visibility === "public" && publicKinds.includes(c.kind));
  const hidden = options.includeHidden ? suite.cases.filter(c => c.visibility === "hidden") : [];
  const counts = Object.fromEntries(PUBLIC_KINDS.map(k => [k, { run: 0, passed: 0 }])) as Record<PublicKind, KindCount>;
  const publicScope: VerificationScope = pub.some(c => c.kind !== "example") ? "PUBLIC_SUITE" : "EXAMPLES_ONLY";
  const verdict = (
    status: SuiteStatus, scope: VerificationScope, allPassed: boolean | null,
    failing: SuiteVerdict["failing"] = null, message: string | null = null
  ): SuiteVerdict => ({ status, scope, trust, counts, hidden: { allPassed }, failing, message });

  if (pub.length === 0 && hidden.length === 0) return verdict("UNVERIFIABLE", "EXAMPLES_ONLY", null, null, "No tests were selected.");
  if (pub.length > 0) {
    const judged = await runPublic(pub, run, counts);
    if (!judged.ok) return verdict(judged.status, publicScope, null, judged.failing, judged.message);
  }
  if (hidden.length === 0) return verdict("PASSED_PARTIAL", publicScope, null);

  const outcome = await runHidden(hidden, run);
  if (outcome === "INFRASTRUCTURE_ERROR") {
    return verdict("INFRASTRUCTURE_ERROR", "FULL_SUITE", null, null, "The code runner is unavailable.");
  }
  if (outcome === "FAILED") return verdict("FAILED_HIDDEN", "FULL_SUITE", false, { visibility: "hidden" });
  return verdict(trust === "DECLARED_TRUSTED" ? "ACCEPTED" : "PASSED_LOCAL", "FULL_SUITE", true);
}

/** One honest sentence about what a verdict means, for the UI. */
export function scopeLabel(v: SuiteVerdict): string {
  const ran = PUBLIC_KINDS.reduce((n, k) => n + v.counts[k].run, 0);
  const tests = (n: number) => `${n} test${n === 1 ? "" : "s"}`;
  switch (v.status) {
    case "ACCEPTED":
      return `Accepted: passed all ${ran} public ${ran === 1 ? "test" : "tests"} and every hidden test.`;
    case "PASSED_LOCAL":
      return "Passed every test in a local check. It wasn't run by a trusted server, so this isn't verified acceptance.";
    case "PASSED_PARTIAL":
      return v.scope === "EXAMPLES_ONLY"
        ? `Passed the ${tests(ran)} from the examples. Hidden tests weren't run, so this isn't full acceptance.`
        : `Passed ${tests(ran)} (examples and public edge cases). Hidden tests weren't run, so this isn't full acceptance.`;
    case "FAILED_HIDDEN":
      return "Failed one or more hidden tests. Hidden test details aren't shown.";
    case "WRONG_ANSWER":
    case "RUNTIME_ERROR":
      return v.failing && v.failing.visibility === "public" ? `Failed test ${v.failing.id}.` : "The program crashed.";
    case "TIMEOUT": return "Timed out, so not every test could be checked.";
    case "OUTPUT_LIMIT": return "Printed too much output to be checked.";
    case "COMPILE_ERROR": return "Doesn't compile.";
    case "UNVERIFIABLE": return "Ran, but the outputs couldn't be checked.";
    case "INFRASTRUCTURE_ERROR": return "Couldn't be checked: the code runner is unavailable.";
  }
}

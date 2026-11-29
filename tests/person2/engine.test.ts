// Engine decisions with a SCRIPTED verifier: the reports are chosen by each
// test, so these check what the engine does with a result, not whether code
// really fails. Real execution is in execution.test.ts.

import { beforeAll, describe, expect, it } from "vitest";
import type { GenerateBugResponse, TestCase } from "../../src/contracts";
import { BugInjectionEngine } from "../../src/person2";
import type { MutationRule } from "../../src/person2/types";
import { PASSED, report, scriptedVerifier, useInstalledGrammars } from "./helpers";

beforeAll(() => useInstalledGrammars());

const CODE = [
  "function findMax(arr) {",
  "  let max = arr[0];",
  "  for (let i = 1; i < arr.length; i++) {",
  "    if (arr[i] > max) {",
  "      max = arr[i];",
  "    }",
  "  }",
  "  return max;",
  "}"
].join("\n");

const TESTS: TestCase[] = [
  { id: "tc-1", input: "[1, 5, 3, 9, 2]", expectedOutput: "9" },
  { id: "tc-2", input: "[-3, -1, -7, -2]", expectedOutput: "-1" }
];

const WRONG = report({ status: "WRONG_ANSWER", passedCount: 1, totalCount: 2,
  failingTestCase: { input: "[-3, -1, -7, -2]", expectedOutput: "-1", actualOutput: "-2" } });

/** Keys of GenerateBugResponse["mutation"] in contracts.ts */
const MUTATION_KEYS = ["brokenLine", "failingTestCase", "mutatedCode", "mutatedLineText", "originalLineText", "ruleApplied"];

function expectFallback(response: GenerateBugResponse, success: boolean) {
  expect(response).toEqual({ success, fallbackRequired: true });
}

describe("BugInjectionEngine (scripted verifier)", () => {
  it("never certifies without a verifier", async () => {
    const { response, report: r } = await new BugInjectionEngine("javascript", TESTS).generateBugWithReport(CODE);
    expectFallback(response, false);
    expect(r.fallbackReason).toBe("NO_VERIFIER");
  });

  it("needs test cases", async () => {
    const verifier = scriptedVerifier([PASSED]);
    const { report: r } = await new BugInjectionEngine("javascript", [], verifier).generateBugWithReport(CODE);
    expect(r.fallbackReason).toBe("NO_TEST_CASES");
    expect(verifier.calls).toHaveLength(0);
  });

  it("refuses when the accepted code fails its own tests", async () => {
    const verifier = scriptedVerifier([WRONG]);
    const { response, report: r } = await new BugInjectionEngine("javascript", TESTS, verifier).generateBugWithReport(CODE);
    expectFallback(response, false);
    expect(r.fallbackReason).toBe("BASELINE_FAILED");
    expect(verifier.calls).toEqual([CODE]); // only the baseline ran
  });

  it("refuses code that doesn't parse, without running it", async () => {
    const verifier = scriptedVerifier([PASSED]);
    const { response, report: r } = await new BugInjectionEngine("javascript", TESTS, verifier)
      .generateBugWithReport("function f( {");
    expectFallback(response, false);
    expect(r.fallbackReason).toBe("SYNTAX_ERROR");
    expect(verifier.calls).toHaveLength(0);
  });

  it("falls back for languages without a grammar", async () => {
    const verifier = scriptedVerifier([PASSED]);
    const { report: r } = await new BugInjectionEngine("python", TESTS, verifier).generateBugWithReport("def f(): return 1");
    expect(r.fallbackReason).toBe("UNSUPPORTED_LANGUAGE");
  });

  it("skips survivors and accepts the first verified failure", async () => {
    // baseline, then: survived, survived, wrong answer
    const verifier = scriptedVerifier([PASSED, PASSED, PASSED, WRONG]);
    const { response, report: r } = await new BugInjectionEngine("javascript", TESTS, verifier).generateBugWithReport(CODE);
    expect(response.success).toBe(true);
    expect(response.fallbackRequired).toBe(false);
    expect(r.attempts.map(a => a.outcome)).toEqual(["REJECTED_SURVIVED", "REJECTED_SURVIVED", "ACCEPTED"]);
    expect(verifier.calls[0]).toBe(CODE);

    const m = response.mutation!;
    expect(Object.keys(m).sort()).toEqual(MUTATION_KEYS);
    expect(Object.keys(m.failingTestCase).sort()).toEqual(["actualOutput", "expectedOutput", "input"]);
    expect(m.failingTestCase).toEqual(WRONG.failingTestCase);
    expect(m.mutatedCode).toBe(verifier.calls[3]); // the code that was run is the code handed out
    const lines = CODE.split("\n"), mutated = m.mutatedCode.split("\n");
    expect(lines[m.brokenLine - 1]).toBe(m.originalLineText);
    expect(mutated[m.brokenLine - 1]).toBe(m.mutatedLineText);
    expect(mutated.filter((line, i) => line !== lines[i])).toEqual([m.mutatedLineText]);
  });

  it("stops after maxAttempts executions and asks for the fallback", async () => {
    const verifier = scriptedVerifier([PASSED]);
    const { response, report: r } = await new BugInjectionEngine("javascript", TESTS, verifier, { maxAttempts: 2 })
      .generateBugWithReport(CODE);
    expectFallback(response, true);
    expect(r.fallbackReason).toBe("NO_VERIFIED_MUTATION");
    expect(r.attempts).toHaveLength(2);
    expect(verifier.calls).toHaveLength(3); // baseline + 2
  });

  it("rejects compile errors, timeouts and unattributable failures, then keeps going", async () => {
    const verifier = scriptedVerifier([
      PASSED,
      report({ status: "COMPILE_ERROR", message: "Line 3: Type error" }),
      report({ status: "TIMEOUT" }),
      report({ status: "RUNTIME_ERROR", failingTestCase: null }),
      report({ status: "WRONG_ANSWER", failingTestCase: { input: "[7]", expectedOutput: "7", actualOutput: "0" } }),
      WRONG
    ]);
    // More candidates than CODE has
    const code = "function f(a, b) {\n  for (let i = 0; i < a; i++) {}\n  if (a > b && b > 0) return true;\n  return a + b;\n}";
    const { response, report: r } = await new BugInjectionEngine("javascript", TESTS, verifier, { maxAttempts: 6 })
      .generateBugWithReport(code);
    expect(r.attempts.map(a => a.outcome)).toEqual([
      "REJECTED_COMPILE", "REJECTED_TIMEOUT", "REJECTED_NO_EVIDENCE", "REJECTED_NO_EVIDENCE", "ACCEPTED"
    ]);
    expect(response.mutation?.failingTestCase).toEqual(WRONG.failingTestCase);
  });

  it("accepts a runtime error on a supplied test case", async () => {
    const crash = report({ status: "RUNTIME_ERROR",
      failingTestCase: { input: TESTS[0].input, expectedOutput: "9", actualOutput: "TypeError: x is undefined" } });
    const verifier = scriptedVerifier([PASSED, crash]);
    const { response } = await new BugInjectionEngine("javascript", TESTS, verifier).generateBugWithReport(CODE);
    expect(response.mutation?.failingTestCase.actualOutput).toBe("TypeError: x is undefined");
  });

  it("aborts when the runner goes down, without certifying", async () => {
    const verifier = scriptedVerifier([PASSED, report({ status: "INFRASTRUCTURE_ERROR", message: "runner down" })]);
    const { response, report: r } = await new BugInjectionEngine("javascript", TESTS, verifier).generateBugWithReport(CODE);
    expectFallback(response, false);
    expect(r.fallbackReason).toBe("INFRASTRUCTURE_ERROR");
    expect(r.attempts.map(a => a.outcome)).toEqual(["ABORTED_INFRASTRUCTURE"]);
  });

  it("treats a throwing or hanging verifier as an infrastructure failure", async () => {
    const throwing = async () => { throw new Error("boom"); };
    const a = await new BugInjectionEngine("javascript", TESTS, throwing).generateBugWithReport(CODE);
    expect(a.report.fallbackReason).toBe("INFRASTRUCTURE_ERROR");

    const hanging = () => new Promise<never>(() => {});
    const b = await new BugInjectionEngine("javascript", TESTS, hanging, { executionTimeoutMs: 50 }).generateBugWithReport(CODE);
    expectFallback(b.response, false);
    expect(b.report.fallbackReason).toBe("INFRASTRUCTURE_ERROR");
  });

  it("rejects mutants that don't parse before running them", async () => {
    const badRule: MutationRule = {
      ruleApplied: "OPERATOR_FLIP", ruleId: "bad", grammars: ["javascript"],
      match: (node, source) => node.type === "return_statement" ? [{
        ruleApplied: "OPERATOR_FLIP", ruleId: "bad", start: source.start(node), end: source.end(node),
        replacement: "return (max;", anchorStart: source.start(node), anchorEnd: source.end(node),
        expectedType: "return_statement", description: "broken"
      }] : []
    };
    const verifier = scriptedVerifier([PASSED, WRONG]);
    const { response, report: r } = await new BugInjectionEngine("javascript", TESTS, verifier, { rules: [badRule] })
      .generateBugWithReport(CODE);
    expectFallback(response, true);
    expect(r.attempts.map(a => a.outcome)).toEqual(["REJECTED_SYNTAX"]);
    expect(verifier.calls).toEqual([CODE]); // the broken mutant never ran
  });

  it("reports no eligible nodes as a graceful fallback", async () => {
    const verifier = scriptedVerifier([PASSED]);
    const { response, report: r } = await new BugInjectionEngine("javascript", TESTS, verifier)
      .generateBugWithReport("function id(x) {\n  return x;\n}");
    expectFallback(response, true);
    expect(r.fallbackReason).toBe("NO_ELIGIBLE_NODES");
  });

  it("generateBug returns only the contract payload", async () => {
    const verifier = scriptedVerifier([PASSED, WRONG]);
    const response = await new BugInjectionEngine("javascript", TESTS, verifier).generateBug(CODE, "s-1", "p-1");
    expect(Object.keys(response).sort()).toEqual(["fallbackRequired", "mutation", "success"]);
  });
});

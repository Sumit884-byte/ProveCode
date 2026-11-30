// v2 rules with REAL execution: for each rule, the original solution passes
// every supplied test, and the mutant the engine hands out genuinely fails
// one, confirmed by re-running it independently. Programs run through the
// production path (createRunTestsVerifier -> runTests -> harness) in a Node
// child process. Piston is NOT involved (see helpers.ts).

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { TestCase } from "../../src/contracts";
import type { ProblemMeta } from "../../src/leetcode/api";
import { BugInjectionEngine, V1_RULES, V2_RULES, createRunTestsVerifier } from "../../src/person2";
import { runTests } from "../../src/runner/run";
import { PASSED, installLocalNodeExecutor, report, scriptedVerifier, useInstalledGrammars } from "./helpers";

vi.mock("../../src/runner/typescript", () => ({
  compileTypeScript: async () => ({ ok: false, errors: "TypeScript isn't used in these tests" })
}));

beforeAll(() => useInstalledGrammars());
let executor: ReturnType<typeof installLocalNodeExecutor> | null = null;
afterEach(() => { executor?.restore(); executor = null; });

interface Problem { meta: ProblemMeta; caseArgs: string[][]; testCases: TestCase[] }

function problem(name: string, params: [string, string][], returns: string, cases: [string[], string][]): Problem {
  return {
    meta: { name, params: params.map(([n, type]) => ({ name: n, type })), return: { type: returns } },
    caseArgs: cases.map(([args]) => args),
    testCases: cases.map(([args, expected], i) => ({ id: `tc-${i + 1}`, input: args.join("\n"), expectedOutput: expected }))
  };
}

const ruleById = (id: string) => {
  const rule = V2_RULES.find(r => r.ruleId === id);
  if (!rule) throw new Error(`no v2 rule ${id}`);
  return rule;
};

/**
 * Run the engine with only `ruleId`, then independently re-run the mutant.
 * Returns the mutation so each test can check its exact line.
 */
async function provenMutant(ruleId: string, p: Problem, code: string) {
  executor = installLocalNodeExecutor();
  const run = (source: string) => runTests("javascript", source, p.meta, p.caseArgs, p.testCases);

  // 1. The original really passes every supplied test
  expect((await run(code)).verdict).toBe("Accepted");

  // 2. The engine (baseline + verification) accepts a mutant from this rule
  const { response, report: r } = await new BugInjectionEngine("javascript", p.testCases, createRunTestsVerifier(run),
    { rules: [ruleById(ruleId)] }).generateBugWithReport(code);
  expect(r.baseline?.status).toBe("PASSED");
  expect(response.fallbackRequired).toBe(false);
  const accepted = r.attempts.find(a => a.outcome === "ACCEPTED")!;
  expect(accepted.ruleId).toBe(ruleId);
  const m = response.mutation!;

  // 3. Re-running the handed-out code independently reproduces the failure
  const rerun = await run(m.mutatedCode);
  expect(["Wrong Answer", "Runtime Error"]).toContain(rerun.verdict);
  const failed = rerun.cases.find(c => c.input === m.failingTestCase.input)!;
  expect(failed.passed).toBe(false);
  expect(failed.expected).toBe(m.failingTestCase.expectedOutput);
  if (failed.error == null) expect(failed.output).toBe(m.failingTestCase.actualOutput);

  // 4. Putting the original line back passes again (exactly one line changed)
  const lines = m.mutatedCode.split("\n");
  lines[m.brokenLine - 1] = m.originalLineText;
  expect(lines.join("\n")).toBe(code);
  return { mutation: m, attempt: accepted };
}

const INTS: [string, string] = ["nums", "integer[]"];

describe("v2 rules, really executed (local Node, not Piston)", () => {
  it("relational-flip: x > t becomes x < t and miscounts", async () => {
    const p = problem("countAbove", [INTS, ["t", "integer"]], "integer", [[["[1,5,9]", "4"], "2"], [["[10,20]", "15"], "1"]]);
    const code = "function countAbove(nums, t) {\n  let c = 0;\n  for (const x of nums) {\n    if (x > t) c++;\n  }\n  return c;\n}";
    const { mutation, attempt } = await provenMutant("relational-flip", p, code);
    expect(mutation).toMatchObject({ brokenLine: 4, mutatedLineText: "    if (x < t) c++;", ruleApplied: "OPERATOR_FLIP",
      failingTestCase: { input: "[1,5,9]\n4", expectedOutput: "2", actualOutput: "1" } });
    expect(attempt).toMatchObject({ originalExpression: "x > t", mutatedExpression: "x < t" });
  }, 30_000);

  it("equality-flip: x === t becomes x !== t", async () => {
    const p = problem("countEqual", [INTS, ["t", "integer"]], "integer", [[["[2,2,2,3]", "2"], "3"], [["[7]", "7"], "1"]]);
    const code = "function countEqual(nums, t) {\n  let c = 0;\n  for (const x of nums) {\n    if (x === t) c++;\n  }\n  return c;\n}";
    const { mutation } = await provenMutant("equality-flip", p, code);
    expect(mutation).toMatchObject({ brokenLine: 4, mutatedLineText: "    if (x !== t) c++;",
      failingTestCase: { input: "[2,2,2,3]\n2", expectedOutput: "3", actualOutput: "1" } });
  }, 30_000);

  it("boolean-literal: the flag starts true instead of false", async () => {
    const p = problem("hasNegative", [INTS], "boolean", [[["[1,2]"], "false"], [["[1,-2]"], "true"]]);
    const code = "function hasNegative(nums) {\n  let found = false;\n  for (const x of nums) {\n    if (x < 0) found = true;\n  }\n  return found;\n}";
    const { mutation } = await provenMutant("boolean-literal", p, code);
    expect(mutation).toMatchObject({ brokenLine: 2, mutatedLineText: "  let found = true;", ruleApplied: "BOUNDARY_NEGATION",
      failingTestCase: { input: "[1,2]", expectedOutput: "false", actualOutput: "true" } });
  }, 30_000);

  it("nested-condition-negation: one half of a range check is negated", async () => {
    const p = problem("countInRange", [INTS, ["lo", "integer"], ["hi", "integer"]], "integer",
      [[["[1,5,6,9]", "2", "8"], "2"], [["[3]", "3", "3"], "1"]]);
    const code = "function countInRange(nums, lo, hi) {\n  let c = 0;\n  for (const x of nums) {\n    if (x >= lo && x <= hi) c++;\n  }\n  return c;\n}";
    const { mutation } = await provenMutant("nested-condition-negation", p, code);
    expect(mutation).toMatchObject({ brokenLine: 4, mutatedLineText: "    if (!(x >= lo) && x <= hi) c++;",
      failingTestCase: { input: "[1,5,6,9]\n2\n8", expectedOutput: "2", actualOutput: "1" } });
  }, 30_000);

  it("return-wrong-variable: returns the count instead of the sum", async () => {
    const p = problem("sumOf", [INTS], "integer", [[["[2,3,4]"], "9"], [["[5]"], "5"]]);
    const code = "function sumOf(nums) {\n  let sum = 0;\n  let count = 0;\n  for (const x of nums) {\n    sum += x;\n    count++;\n  }\n  return sum;\n}";
    const { mutation } = await provenMutant("return-wrong-variable", p, code);
    expect(mutation).toMatchObject({ brokenLine: 8, mutatedLineText: "  return count;", ruleApplied: "RETURN_TAMPER",
      failingTestCase: { input: "[2,3,4]", expectedOutput: "9", actualOutput: "3" } });
  }, 30_000);

  it("loop-bound-shift: i < k stops one step early", async () => {
    const p = problem("sumFirst", [INTS, ["k", "integer"]], "integer", [[["[1,2,3,4]", "3"], "6"], [["[5]", "1"], "5"]]);
    const code = "function sumFirst(nums, k) {\n  let s = 0;\n  for (let i = 0; i < k; i++) s += nums[i];\n  return s;\n}";
    const { mutation } = await provenMutant("loop-bound-shift", p, code);
    expect(mutation).toMatchObject({ brokenLine: 3, mutatedLineText: "  for (let i = 0; i < k - 1; i++) s += nums[i];", ruleApplied: "OFF_BY_ONE",
      failingTestCase: { input: "[1,2,3,4]\n3", expectedOutput: "6", actualOutput: "3" } });
  }, 30_000);

  it("loop-bound-shift: k > i (counter on the right) changes the bound, not the counter", async () => {
    const p = problem("sumFirst", [INTS, ["k", "integer"]], "integer", [[["[1,2,3,4]", "3"], "6"], [["[5]", "1"], "5"]]);
    const code = "function sumFirst(nums, k) {\n  let s = 0;\n  for (let i = 0; k > i; i++) s += nums[i];\n  return s;\n}";
    const { mutation } = await provenMutant("loop-bound-shift", p, code);
    expect(mutation).toMatchObject({ mutatedLineText: "  for (let i = 0; k - 1 > i; i++) s += nums[i];",
      failingTestCase: { input: "[1,2,3,4]\n3", expectedOutput: "6", actualOutput: "3" } });
  }, 30_000);

  it("loop-bound-shift: 0 <= i when counting down skips index 0", async () => {
    const p = problem("sumBackwards", [INTS], "integer", [[["[5,1,2]"], "8"], [["[4]"], "4"]]);
    const code = "function sumBackwards(nums) {\n  let s = 0;\n  for (let i = nums.length - 1; 0 <= i; i--) s += nums[i];\n  return s;\n}";
    const { mutation } = await provenMutant("loop-bound-shift", p, code);
    expect(mutation).toMatchObject({ mutatedLineText: "  for (let i = nums.length - 1; 1 <= i; i--) s += nums[i];",
      failingTestCase: { input: "[5,1,2]", expectedOutput: "8", actualOutput: "3" } });
  }, 30_000);
});

// ----------------------------------------------------------------------------
// Reaching v2 within the default 6 executions. SCRIPTED verifier: these check
// the engine's ordering and budget, not real failures.
// ----------------------------------------------------------------------------

const V1_IDS = new Set(V1_RULES.map(r => r.ruleId));
const V2_IDS = new Set(V2_RULES.map(r => r.ruleId));

describe("v2 reachability under the default attempt limit (scripted verifier)", () => {
  const TESTS: TestCase[] = [{ id: "tc-1", input: "[1, 5, 9]", expectedOutput: "9" }];
  const WRONG = report({ status: "WRONG_ANSWER", failingTestCase: { input: "[1, 5, 9]", expectedOutput: "9", actualOutput: "1" } });

  it("tries v2 after the v1 survivors when there are fewer than 6 v1 candidates", async () => {
    // findMax has exactly 4 v1 candidates; all survive, then a v2 candidate fails a test
    const code = "function findMax(arr) {\n  let max = arr[0];\n  for (let i = 1; i < arr.length; i++) {\n    if (arr[i] > max) {\n      max = arr[i];\n    }\n  }\n  return max;\n}";
    const verifier = scriptedVerifier([PASSED, PASSED, PASSED, PASSED, PASSED, WRONG]);
    const { response, report: r } = await new BugInjectionEngine("javascript", TESTS, verifier).generateBugWithReport(code);
    expect(r.attempts.map(a => V1_IDS.has(a.ruleId) ? "v1" : "v2")).toEqual(["v1", "v1", "v1", "v1", "v2"]);
    expect(r.attempts.map(a => a.outcome)).toEqual([
      "REJECTED_SURVIVED", "REJECTED_SURVIVED", "REJECTED_SURVIVED", "REJECTED_SURVIVED", "ACCEPTED"]);
    expect(V2_IDS.has(r.attempts[4].ruleId)).toBe(true);
    expect(response.fallbackRequired).toBe(false);
  });

  it("falls back safely, without trying v2, when 6 or more v1 candidates all survive", async () => {
    const code = [
      "function f(a, b, c) {",
      "  for (let i = 0; i < a; i++) {}",
      "  for (let j = 1; j < b; j++) {}",
      "  if (a > b && b > c) return true;",
      "  return a + b > c;",
      "}"
    ].join("\n");
    const verifier = scriptedVerifier([PASSED]); // baseline and every mutant pass
    const { response, report: r } = await new BugInjectionEngine("javascript", TESTS, verifier).generateBugWithReport(code);
    expect(r.candidatesFound).toBeGreaterThan(6);
    expect(r.attempts).toHaveLength(6); // the production default, unchanged
    expect(r.attempts.every(a => V1_IDS.has(a.ruleId))).toBe(true); // v2 never reached
    expect(verifier.calls).toHaveLength(7); // baseline + 6
    expect(response).toEqual({ success: true, fallbackRequired: true });
    expect(r.fallbackReason).toBe("NO_VERIFIED_MUTATION");
  });
});

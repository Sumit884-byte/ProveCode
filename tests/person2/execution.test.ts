// REAL execution: the production path main.ts uses (createRunTestsVerifier
// -> runner/run.ts runTests -> runner/harness.ts driver), with every program
// actually run by Node in a child process. Piston itself is NOT involved:
// fetch("/api/run") is answered by installLocalNodeExecutor() in helpers.ts.
// TypeScript is compiled with typescript.transpileModule instead of Monaco's
// worker (no DOM in Node), so type errors aren't checked here.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupportedLanguage, TestCase } from "../../src/contracts";
import type { ProblemMeta } from "../../src/leetcode/api";
import { BugInjectionEngine, V1_RULES, classifyRunResult, createRunTestsVerifier } from "../../src/person2";
import { runTests } from "../../src/runner/run";
import { installLocalNodeExecutor, useInstalledGrammars } from "./helpers";

vi.mock("../../src/runner/typescript", async () => {
  const ts = (await import("typescript")).default;
  return {
    compileTypeScript: async (code: string) => {
      const out = ts.transpileModule(code, {
        compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
        reportDiagnostics: true
      });
      const errors = (out.diagnostics ?? []).map(d => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
      return errors.length ? { ok: false, errors: errors.join("\n") } : { ok: true, js: out.outputText };
    }
  };
});

beforeAll(() => useInstalledGrammars());

let executor: ReturnType<typeof installLocalNodeExecutor> | null = null;
afterEach(() => { executor?.restore(); executor = null; });

interface Problem { meta: ProblemMeta; caseArgs: string[][]; testCases: TestCase[] }

function problem(meta: ProblemMeta, cases: [string[], string][]): Problem {
  return {
    meta,
    caseArgs: cases.map(([args]) => args),
    testCases: cases.map(([args, expected], i) => ({ id: `tc-${i + 1}`, input: args.join("\n"), expectedOutput: expected }))
  };
}

/** The same verifier main.ts builds. */
function verifierFor(language: SupportedLanguage, p: Problem) {
  return createRunTestsVerifier(code => runTests(language, code, p.meta, p.caseArgs, p.testCases));
}

const FIND_MAX = problem(
  { name: "findMax", params: [{ name: "arr", type: "integer[]" }], return: { type: "integer" } },
  [[["[1, 5, 3, 9, 2]"], "9"], [["[-3, -1, -7, -2]"], "-1"], [["[42]"], "42"]]
);

const FIND_MAX_JS = [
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

const FIND_MAX_TS = FIND_MAX_JS.replace("findMax(arr)", "findMax(arr: number[]): number");

describe("real execution through runTests (local Node, not Piston)", () => {
  it("JavaScript: skips a surviving mutant and returns one that genuinely fails a test", async () => {
    executor = installLocalNodeExecutor();
    const verifier = verifierFor("javascript", FIND_MAX);
    const { response, report } = await new BugInjectionEngine("javascript", FIND_MAX.testCases, verifier)
      .generateBugWithReport(FIND_MAX_JS);

    expect(report.baseline?.status).toBe("PASSED");
    // i <= arr.length reads arr[arr.length] (undefined > max is false): really equivalent here
    expect(report.attempts[0]).toMatchObject({ ruleApplied: "OFF_BY_ONE", outcome: "REJECTED_SURVIVED" });
    expect(report.attempts[1]).toMatchObject({ ruleApplied: "LOOP_INIT_SHIFT", outcome: "ACCEPTED" });

    expect(response).toMatchObject({ success: true, fallbackRequired: false });
    expect(response.mutation).toEqual({
      mutatedCode: FIND_MAX_JS.replace("let i = 1", "let i = 2"),
      brokenLine: 3,
      originalLineText: "  for (let i = 1; i < arr.length; i++) {",
      mutatedLineText: "  for (let i = 2; i < arr.length; i++) {",
      ruleApplied: "LOOP_INIT_SHIFT",
      failingTestCase: { input: "[-3, -1, -7, -2]", expectedOutput: "-1", actualOutput: "-2" }
    });

    // Independently re-run the handed-out code: the failure reproduces
    const rerun = await runTests("javascript", response.mutation!.mutatedCode, FIND_MAX.meta, FIND_MAX.caseArgs, FIND_MAX.testCases);
    expect(rerun.verdict).toBe("Wrong Answer");
    expect(rerun.cases[1]).toMatchObject({ output: "-2", passed: false });
    // and putting the original line back passes again
    const lines = response.mutation!.mutatedCode.split("\n");
    lines[response.mutation!.brokenLine - 1] = response.mutation!.originalLineText;
    expect((await runTests("javascript", lines.join("\n"), FIND_MAX.meta, FIND_MAX.caseArgs, FIND_MAX.testCases)).verdict)
      .toBe("Accepted");
  }, 30_000);

  it("TypeScript: same pipeline after compiling", async () => {
    executor = installLocalNodeExecutor();
    const { response, report } = await new BugInjectionEngine("typescript", FIND_MAX.testCases, verifierFor("typescript", FIND_MAX))
      .generateBugWithReport(FIND_MAX_TS);
    expect(report.baseline?.status).toBe("PASSED");
    expect(response.fallbackRequired).toBe(false);
    expect(response.mutation).toMatchObject({
      brokenLine: 3, ruleApplied: "LOOP_INIT_SHIFT",
      failingTestCase: { input: "[-3, -1, -7, -2]", expectedOutput: "-1", actualOutput: "-2" }
    });
  }, 30_000);

  // Regression: generateBug() returns the contract payload itself, not a
  // { response, report } wrapper (destructuring { response } gave undefined)
  it("TypeScript: generateBug returns the GenerateBugResponse directly", async () => {
    executor = installLocalNodeExecutor();
    const engine = new BugInjectionEngine("typescript", FIND_MAX.testCases, verifierFor("typescript", FIND_MAX));
    const payload = await engine.generateBug(FIND_MAX_TS);
    expect(payload).not.toHaveProperty("response");
    expect(payload).not.toHaveProperty("report");
    expect(payload.success).toBe(true);
    expect(payload.fallbackRequired).toBe(false);
    expect(payload.mutation).toMatchObject({
      brokenLine: 3, ruleApplied: "LOOP_INIT_SHIFT",
      failingTestCase: { input: "[-3, -1, -7, -2]", expectedOutput: "-1", actualOutput: "-2" }
    });
    // Same verified result as the report-returning method (the engine is deterministic)
    expect(payload).toEqual((await engine.generateBugWithReport(FIND_MAX_TS)).response);
  }, 30_000);

  it("detects a genuine runtime error on a test case", async () => {
    executor = installLocalNodeExecutor();
    const p = problem(
      { name: "totalLength", params: [{ name: "words", type: "string[]" }], return: { type: "integer" } },
      [[['["ab","c"]'], "3"], [['["xyz"]'], "3"]]
    );
    const code = [
      "function totalLength(words) {",
      "  let total = 0;",
      "  for (let i = 0; i < words.length; i++) {",
      "    total += words[i].length;",
      "  }",
      "  return total;",
      "}"
    ].join("\n");
    const { response, report } = await new BugInjectionEngine("javascript", p.testCases, verifierFor("javascript", p))
      .generateBugWithReport(code);
    expect(report.attempts[0].execution?.status).toBe("RUNTIME_ERROR");
    expect(response.mutation).toMatchObject({
      brokenLine: 3,
      mutatedLineText: "  for (let i = 0; i <= words.length; i++) {",
      ruleApplied: "OFF_BY_ONE",
      failingTestCase: { input: '["ab","c"]', expectedOutput: "3" }
    });
    expect(response.mutation!.failingTestCase.actualOutput).toMatch(/TypeError/);
  }, 30_000);

  const IS_POSITIVE = problem(
    { name: "isPositive", params: [{ name: "n", type: "integer" }], return: { type: "boolean" } },
    [[["5"], "true"], [["-3"], "false"]]
  );
  const IS_POSITIVE_JS = "function isPositive(n) {\n  return n > 0;\n}"; // n >= 0 isn't caught: no test uses 0

  // With only the v1 rules (v2 would find n < 0, see the next test)
  it("falls back gracefully when every mutant really passes", async () => {
    executor = installLocalNodeExecutor();
    const { response, report } = await new BugInjectionEngine("javascript", IS_POSITIVE.testCases,
      verifierFor("javascript", IS_POSITIVE), { rules: V1_RULES })
      .generateBugWithReport(IS_POSITIVE_JS);
    expect(response).toEqual({ success: true, fallbackRequired: true });
    expect(report.fallbackReason).toBe("NO_VERIFIED_MUTATION");
    expect(report.attempts.map(a => [a.mutatedLineText.trim(), a.outcome])).toEqual([["return n >= 0;", "REJECTED_SURVIVED"]]);
  }, 30_000);

  it("v2: after the v1 survivor, a v2 rule really breaks a test", async () => {
    executor = installLocalNodeExecutor();
    const { response, report } = await new BugInjectionEngine("javascript", IS_POSITIVE.testCases,
      verifierFor("javascript", IS_POSITIVE)).generateBugWithReport(IS_POSITIVE_JS);
    expect(report.attempts.map(a => [a.ruleId, a.outcome])).toEqual([
      ["relational-boundary", "REJECTED_SURVIVED"],
      ["relational-flip", "ACCEPTED"]
    ]);
    expect(report.attempts[1]).toMatchObject({ column: 12, originalExpression: "n > 0", mutatedExpression: "n < 0" });
    expect(response.mutation).toEqual({
      mutatedCode: "function isPositive(n) {\n  return n < 0;\n}",
      brokenLine: 2,
      originalLineText: "  return n > 0;",
      mutatedLineText: "  return n < 0;",
      ruleApplied: "OPERATOR_FLIP",
      failingTestCase: { input: "5", expectedOutput: "true", actualOutput: "false" }
    });
  }, 30_000);

  it("refuses when the accepted code really fails a test", async () => {
    executor = installLocalNodeExecutor();
    const buggy = FIND_MAX_JS.replace("let max = arr[0]", "let max = 0");
    const { response, report } = await new BugInjectionEngine("javascript", FIND_MAX.testCases, verifierFor("javascript", FIND_MAX))
      .generateBugWithReport(buggy);
    expect(response).toEqual({ success: false, fallbackRequired: true });
    expect(report.fallbackReason).toBe("BASELINE_FAILED");
    expect(report.baseline?.status).toBe("WRONG_ANSWER");
    expect(executor.runs).toBe(1);
  }, 30_000);

  it("classifies a real timeout", async () => {
    executor = installLocalNodeExecutor();
    const result = await runTests("javascript", "function findMax(arr) {\n  while (true) {}\n}",
      FIND_MAX.meta, FIND_MAX.caseArgs, FIND_MAX.testCases);
    expect(classifyRunResult(result)).toMatchObject({ status: "TIMEOUT", failingTestCase: null });
  }, 30_000);

  it("classifies a compile error", async () => {
    executor = installLocalNodeExecutor();
    const result = await runTests("typescript", "function findMax(arr: number[]): number {\n  return arr[0\n}",
      FIND_MAX.meta, FIND_MAX.caseArgs, FIND_MAX.testCases);
    expect(classifyRunResult(result).status).toBe("COMPILE_ERROR");
    expect(executor.runs).toBe(0);
  }, 30_000);

  it("never certifies when the runner is unreachable", async () => {
    executor = installLocalNodeExecutor("down");
    const { response, report } = await new BugInjectionEngine("javascript", FIND_MAX.testCases, verifierFor("javascript", FIND_MAX))
      .generateBugWithReport(FIND_MAX_JS);
    expect(response).toEqual({ success: false, fallbackRequired: true });
    expect(report.fallbackReason).toBe("INFRASTRUCTURE_ERROR");
    expect(report.baseline?.status).toBe("INFRASTRUCTURE_ERROR");
  }, 30_000);
});

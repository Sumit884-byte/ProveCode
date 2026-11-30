// Phase 1: structured suites, honest scope, hidden-case redaction.
// Solutions REALLY run (runner/run.ts runTests + the harness, executed by
// Node in a child process). Piston is NOT involved; see tests/person2/helpers.ts.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BugInjectionEngine, createRunTestsVerifier } from "../../src/person2";
import { runTests } from "../../src/runner/run";
import {
  SuiteCase, SuiteRunner, SuiteVerdict, TestSuite, publicCases, scopeLabel, validateSuite, verifySuite, withHiddenCases
} from "../../src/verification/suite";
import { FIND_MAX_SUITE } from "../../src/verification/suites/findMax";
import { DEMO_PROBLEM } from "../../src/workspace/problem";
import { installLocalNodeExecutor, useInstalledGrammars } from "../person2/helpers";

vi.mock("../../src/runner/typescript", () => ({
  compileTypeScript: async () => ({ ok: false, errors: "TypeScript isn't used in these tests" })
}));

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
// SYNTHETIC, public hidden-shaped cases. Real hidden fixtures live outside the repository.
const HIDDEN: SuiteCase[] = JSON.parse(readFileSync(join(ROOT, "tests", "fixtures", "prob-001.hidden.synthetic.json"), "utf8")).cases;
const FULL: TestSuite = withHiddenCases(FIND_MAX_SUITE, HIDDEN);

const CORRECT = [
  "function findMax(arr) {",
  "  let max = arr[0];",
  "  for (let i = 1; i < arr.length; i++) {",
  "    if (arr[i] > max) max = arr[i];",
  "  }",
  "  return max;",
  "}"
].join("\n");
// Passes all three examples, but never looks at the last element
const SKIPS_LAST = CORRECT.replace("i < arr.length;", "i < arr.length - 1;");
// Correct, except it crashes on two-element arrays and puts the input in the error
const LEAKS_INPUT = CORRECT.replace("let max = arr[0];", "if (arr.length === 2) throw new Error('saw ' + JSON.stringify(arr));\n  let max = arr[0];");

const runnerFor = (code: string): SuiteRunner => (caseArgs, testCases) =>
  runTests("javascript", code, DEMO_PROBLEM.meta, caseArgs, testCases);

/** Every hidden argument, as it would appear in any leaked text. */
const HIDDEN_ARGS = HIDDEN.flatMap(c => c.args.map(a => a.replace(/\s/g, "")));
function expectNoHiddenData(value: unknown) {
  const text = JSON.stringify(value).replace(/\s/g, "");
  for (const arg of HIDDEN_ARGS) expect(text).not.toContain(arg.slice(1, -1));
  for (const c of HIDDEN) {
    expect(text).not.toContain(`"${c.expectedOutput}"`);
    expect(text).not.toContain(`"${c.id}"`);
  }
}

/** A hidden failure must say nothing beyond "a hidden test failed". */
function expectOpaqueHiddenFailure(v: SuiteVerdict) {
  expect(v.status).toBe("FAILED_HIDDEN");
  expect(v.failing).toEqual({ visibility: "hidden" });
  expect(v.hidden).toEqual({ allPassed: false });
  expect(v.message).toBeNull();
  expect(v.counts).not.toHaveProperty("hidden");
  expect(scopeLabel(v)).toBe("Failed one or more hidden tests. Hidden test details aren't shown.");
  expectNoHiddenData(v);
}

let executor: ReturnType<typeof installLocalNodeExecutor> | null = null;
beforeAll(() => useInstalledGrammars());
afterEach(() => { executor?.restore(); executor = null; });

describe("suite model", () => {
  it("the demo suite and hidden fixture are well-formed", () => {
    expect(validateSuite(FULL)).toEqual([]);
    expect(HIDDEN.length).toBeGreaterThan(0);
    expect(HIDDEN.every(c => c.kind === "hidden" && c.visibility === "hidden")).toBe(true);
  });

  it("its examples are exactly the demo problem's examples", () => {
    const { testCases, caseArgs } = publicCases(FIND_MAX_SUITE, ["example"]);
    expect(testCases).toEqual(DEMO_PROBLEM.testCases);
    expect(caseArgs).toEqual(DEMO_PROBLEM.caseArgs);
  });

  it("rejects malformed suites", () => {
    const bad: TestSuite = { problemId: "x", constraints: "", cases: [
      { id: "a", kind: "hidden", visibility: "public", args: ["[1]"], expectedOutput: "1", note: "" },
      { id: "a", kind: "edge", visibility: "public", args: ["[1"], expectedOutput: "", note: "" }
    ] };
    expect(validateSuite(bad)).toEqual([
      'a: kind "hidden" and visibility "hidden" must go together',
      "Duplicate case id a",
      "a: no expected output",
      "a: argument isn't JSON: [1",
      "The suite has no examples"
    ]);
  });

  it("publicCases never includes hidden cases", () => {
    const { testCases, caseArgs } = publicCases(FULL);
    expect(testCases.map(t => t.id)).not.toContain("h-1");
    expectNoHiddenData({ testCases, caseArgs });
  });

  it("no browser code imports the hidden fixtures", () => {
    const files: string[] = [];
    const walk = (dir: string) => readdirSync(dir).forEach(name => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path); else if (/\.(ts|js|json|html)$/.test(name)) files.push(path);
    });
    walk(join(ROOT, "src"));
    files.push(join(ROOT, "index.html"));
    for (const file of files) expect(readFileSync(file, "utf8"), file).not.toMatch(/server\/fixtures|\.hidden\.json/);
  });
});

describe("verification scope (real execution, local Node)", () => {
  it("a correct solution: examples only and public suite are partial; a local full run is PASSED_LOCAL, not ACCEPTED", async () => {
    executor = installLocalNodeExecutor();
    const examples = await verifySuite(FULL, runnerFor(CORRECT), { publicKinds: ["example"] });
    expect(examples).toMatchObject({ status: "PASSED_PARTIAL", scope: "EXAMPLES_ONLY", trust: "LOCAL_UNTRUSTED", failing: null, hidden: { allPassed: null } });
    expect(scopeLabel(examples)).toMatch(/isn't full acceptance/);

    const pub = await verifySuite(FULL, runnerFor(CORRECT));
    expect(pub).toMatchObject({ status: "PASSED_PARTIAL", scope: "PUBLIC_SUITE" });
    expect(pub.counts.boundary).toEqual({ run: 3, passed: 3 });

    const local = await verifySuite(FULL, runnerFor(CORRECT), { includeHidden: true });
    expect(local).toMatchObject({ status: "PASSED_LOCAL", scope: "FULL_SUITE", trust: "LOCAL_UNTRUSTED", hidden: { allPassed: true } });
    expect(scopeLabel(local)).toBe("Passed every test in a local check. It wasn't run by a trusted server, so this isn't verified acceptance.");
  }, 30_000);

  // trustedRunner models what the future Phase 3 server would declare. It is a
  // display gate only: this test is NOT evidence of trusted verification.
  it("ACCEPTED needs the declared trusted runner, and still shows no hidden counts", async () => {
    executor = installLocalNodeExecutor();
    const full = await verifySuite(FULL, runnerFor(CORRECT), { includeHidden: true, trustedRunner: true });
    expect(full).toMatchObject({ status: "ACCEPTED", scope: "FULL_SUITE", trust: "DECLARED_TRUSTED", hidden: { allPassed: true } });
    expect(full.hidden).toEqual({ allPassed: true });
    expect(full.counts).not.toHaveProperty("hidden");
    const publicCount = FULL.cases.filter(c => c.visibility === "public").length;
    expect(scopeLabel(full)).toBe(`Accepted: passed all ${publicCount} public tests and every hidden test.`);
    expectNoHiddenData(full);

    const noHidden = await verifySuite(FIND_MAX_SUITE, runnerFor(CORRECT), { includeHidden: true, trustedRunner: true });
    expect(noHidden.status).toBe("PASSED_PARTIAL"); // a suite without hidden cases can never be ACCEPTED
  }, 30_000);

  it("REGRESSION: passing every example but failing a hidden edge case is not accepted", async () => {
    executor = installLocalNodeExecutor();
    const examples = await verifySuite(FULL, runnerFor(SKIPS_LAST), { publicKinds: ["example"] });
    expect(examples.status).toBe("PASSED_PARTIAL"); // the examples really don't catch it

    for (const trustedRunner of [false, true]) {
      const withHidden = await verifySuite(FULL, runnerFor(SKIPS_LAST), { publicKinds: ["example"], includeHidden: true, trustedRunner });
      expect(withHidden.scope).toBe("FULL_SUITE");
      expectOpaqueHiddenFailure(withHidden);
    }
  }, 30_000);

  it("REGRESSION: the public regression case catches the same bug, with its details shown", async () => {
    executor = installLocalNodeExecutor();
    const pub = await verifySuite(FULL, runnerFor(SKIPS_LAST));
    expect(pub).toMatchObject({
      status: "WRONG_ANSWER", scope: "PUBLIC_SUITE",
      failing: { id: "bound-large-last", visibility: "public", expectedOutput: "999999" }
    });
  }, 30_000);

  it("never leaks hidden inputs through a runtime error message, nor says it was a crash", async () => {
    executor = installLocalNodeExecutor();
    expectOpaqueHiddenFailure(await verifySuite(FULL, runnerFor(LEAKS_INPUT), { includeHidden: true }));
  }, 30_000);

  it("a hidden timeout looks exactly like any other hidden failure", async () => {
    executor = installLocalNodeExecutor();
    const hangsOnPairs = CORRECT.replace("let max = arr[0];", "if (arr.length === 2) while (true) {}\n  let max = arr[0];");
    expectOpaqueHiddenFailure(await verifySuite(FULL, runnerFor(hangsOnPairs), { includeHidden: true }));
  }, 30_000);

  it("reports timeouts and an unreachable runner without claiming acceptance", async () => {
    executor = installLocalNodeExecutor();
    const loop = await verifySuite(FULL, runnerFor("function findMax(arr) {\n  while (true) {}\n}"), { publicKinds: ["example"] });
    expect(loop).toMatchObject({ status: "TIMEOUT", scope: "EXAMPLES_ONLY" });
    executor.restore();

    executor = installLocalNodeExecutor("down");
    const down = await verifySuite(FULL, runnerFor(CORRECT), { includeHidden: true });
    expect(down.status).toBe("INFRASTRUCTURE_ERROR");
  }, 30_000);
});

describe("mutation verification on the public suite (real execution, local Node)", () => {
  const verifier = () => {
    const { testCases, caseArgs } = publicCases(FIND_MAX_SUITE);
    return { testCases, verify: createRunTestsVerifier(code => runTests("javascript", code, DEMO_PROBLEM.meta, caseArgs, testCases)) };
  };

  it("refuses to plant a bug in code that passes the examples but fails the public suite", async () => {
    executor = installLocalNodeExecutor();
    const { testCases, verify } = verifier();
    const { response, report } = await new BugInjectionEngine("javascript", testCases, verify).generateBugWithReport(SKIPS_LAST);
    expect(response).toEqual({ success: false, fallbackRequired: true });
    expect(report.fallbackReason).toBe("BASELINE_FAILED");
  }, 30_000);

  it("accepts a mutant only with a failing public case", async () => {
    executor = installLocalNodeExecutor();
    const { testCases, verify } = verifier();
    const response = await new BugInjectionEngine("javascript", testCases, verify).generateBug(CORRECT);
    expect(response.fallbackRequired).toBe(false);
    const failing = response.mutation!.failingTestCase;
    expect(testCases.some(t => t.input === failing.input && t.expectedOutput === failing.expectedOutput)).toBe(true);
    expectNoHiddenData(response);
  }, 60_000);
});

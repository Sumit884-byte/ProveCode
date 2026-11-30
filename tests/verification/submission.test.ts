// Phase 1 integration: what Submit runs, and how a browser-side result may be
// labelled. Browser results are never authoritative, so they can never be
// labelled plain "Accepted", whatever scope a caller passes.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { RunVerdict } from "../../src/runner/run";
import { runScopeNote, runVerdictLabel } from "../../src/runner/resultView";
import { submissionCases } from "../../src/verification/registry";
import { FIND_MAX_SUITE } from "../../src/verification/suites/findMax";
import { DEMO_PROBLEM } from "../../src/workspace/problem";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const VERDICTS: RunVerdict[] = [
  "Accepted", "Finished", "Wrong Answer", "Runtime Error", "Compile Error", "Time Limit Exceeded",
  "Output Limit Exceeded", "Not Supported", "Runner Unavailable"
];

describe("Submit's cases", () => {
  const examples = { testCases: DEMO_PROBLEM.testCases, caseArgs: DEMO_PROBLEM.caseArgs };

  it("orders small cases first, so large boundary inputs are only shown when nothing smaller fails", () => {
    const { labels } = submissionCases(DEMO_PROBLEM.id, examples);
    const kinds = labels.map(l => l.split(" ")[0]);
    expect(kinds.lastIndexOf("Regression")).toBeLessThan(kinds.indexOf("Boundary"));
    expect(kinds.lastIndexOf("Edge")).toBeLessThan(kinds.indexOf("Regression"));
  });

  it("the demo problem runs its whole public suite: examples first, then edge, regression and boundary", () => {
    const cases = submissionCases(DEMO_PROBLEM.id, examples);
    const publicCount = FIND_MAX_SUITE.cases.filter(c => c.visibility === "public").length;
    expect(cases.scope).toBe("PUBLIC_SUITE");
    expect(cases.testCases).toHaveLength(publicCount);
    expect(cases.caseArgs).toHaveLength(publicCount);
    expect(cases.testCases.slice(0, 3)).toEqual(DEMO_PROBLEM.testCases);
    expect(cases.labels.slice(0, 4)).toEqual(["Case 1", "Case 2", "Case 3", "Edge 1"]);
    expect(cases.labels).toContain("Boundary 1");
    expect(cases.labels).toContain("Regression 1");
  });

  it("the browser-bundled suite has no hidden cases at all", () => {
    expect(FIND_MAX_SUITE.cases.every(c => c.visibility === "public" && c.kind !== "hidden")).toBe(true);
  });

  it("problems without an authored suite run their examples only", () => {
    const leetcode = { testCases: [{ id: "x", input: "[1]", expectedOutput: "1" }], caseArgs: [["[1]"]] };
    expect(submissionCases("lc-two-sum", leetcode)).toEqual({
      testCases: leetcode.testCases, caseArgs: leetcode.caseArgs, labels: ["Case 1"], scope: "EXAMPLES_ONLY"
    });
  });

  it("falls back to the examples if the suite's examples no longer match the problem's", () => {
    const changed = { testCases: [{ ...DEMO_PROBLEM.testCases[0], expectedOutput: "8" }], caseArgs: [DEMO_PROBLEM.caseArgs[0]] };
    expect(submissionCases(DEMO_PROBLEM.id, changed).scope).toBe("EXAMPLES_ONLY");
  });
});

describe("labels for browser-side results", () => {
  it("a pass is always qualified, never plain \"Accepted\"", () => {
    for (const scope of ["EXAMPLES_ONLY", "PUBLIC_SUITE", "FULL_SUITE", undefined] as const) {
      // FULL_SUITE isn't a valid browser scope; a forged one must still be qualified
      const label = runVerdictLabel({ verdict: "Accepted" }, scope as never);
      expect(label).not.toBe("Accepted");
      expect(label).toMatch(/^Accepted \((visible|public) tests only\)$/);
    }
    expect(runVerdictLabel({ verdict: "Accepted" }, "PUBLIC_SUITE")).toBe("Accepted (public tests only)");
    expect(runVerdictLabel({ verdict: "Accepted" }, "FULL_SUITE" as never)).toBe("Accepted (visible tests only)");
  });

  it("other verdicts are shown as they are", () => {
    for (const verdict of VERDICTS.filter(v => v !== "Accepted")) expect(runVerdictLabel({ verdict })).toBe(verdict);
  });

  it("the note says hidden tests weren't run", () => {
    expect(runScopeNote({ verdict: "Accepted", cases: [] }, "PUBLIC_SUITE")).toMatch(/Hidden tests weren't run.*isn't verified acceptance/);
    expect(runScopeNote({ verdict: "Accepted", cases: [] })).toMatch(/Hidden tests weren't run, so this isn't full acceptance/);
    expect(runScopeNote({ verdict: "Wrong Answer", cases: [] })).toBeNull();
  });

  it("no source file passes FULL_SUITE to renderRunResult, or labels a run with its raw verdict", () => {
    const files: string[] = [];
    const walk = (dir: string) => readdirSync(dir).forEach(name => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path); else if (path.endsWith(".ts")) files.push(path);
    });
    walk(join(ROOT, "src"));
    const callers: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const call of text.matchAll(/renderRunResult\(([^;]*)\);/g)) {
        callers.push(file);
        expect(call[1], file).not.toMatch(/FULL_SUITE/);
      }
      expect(/announce\(`Test result: \$\{[a-zA-Z]+\.verdict\}`\)/.test(text), `raw verdict announced in ${file}`).toBe(false);
      expect(/record\('Tests', [a-zA-Z]+\.verdict/.test(text), `raw verdict recorded in ${file}`).toBe(false);
    }
    expect(callers.length).toBeGreaterThan(0);
  });
});

// Mutation engine v2 rules: a positive and a negative case for each, and
// every positive mutant must re-parse with the expected shape.

import { beforeAll, describe, expect, it } from "vitest";
import { parseSource } from "../../src/person2";
import { checkMutatedSyntax } from "../../src/person2/apply";
import { findCandidates, orderCandidates } from "../../src/person2/rules";
import type { AppliedMutation } from "../../src/person2/types";
import { BugInjectionEngine, V2_RULES } from "../../src/person2";
import { PASSED, mutationsOf, report, scriptedVerifier, useInstalledGrammars } from "./helpers";

beforeAll(() => useInstalledGrammars());

type Lang = "javascript" | "typescript";
const summary = (m: AppliedMutation) => [m.brokenLine, m.originalLineText.trim(), m.mutatedLineText.trim()];

async function ofRule(code: string, ruleId: string, language: Lang = "javascript"): Promise<AppliedMutation[]> {
  return (await mutationsOf(language, code)).filter(m => m.candidate.ruleId === ruleId);
}

async function expectRule(code: string, ruleId: string, expected: unknown[][], language: Lang = "javascript") {
  const found = await ofRule(code, ruleId, language);
  expect(found.map(summary)).toEqual(expected);
  for (const m of found) {
    expect(m.candidate.tier).toBe(2);
    expect(await checkMutatedSyntax(language, m)).toEqual({ ok: true });
  }
}

describe("relational-flip (OPERATOR_FLIP)", () => {
  it("reverses comparisons", async () => {
    await expectRule("if (a < b) x();\nwhile (i >= n) y();", "relational-flip", [
      [1, "if (a < b) x();", "if (a > b) x();"],
      [2, "while (i >= n) y();", "while (i <= n) y();"]
    ]);
  });
  it("skips comparisons of a value with itself, and TypeScript generics", async () => {
    await expectRule("const z = a < a;", "relational-flip", []);
    await expectRule("const m = new Map<string, Array<number>>();", "relational-flip", [], "typescript");
  });
});

describe("equality-flip (OPERATOR_FLIP)", () => {
  it("flips equality outside returns", async () => {
    await expectRule("if (a === b) f();\nconst same = x != y;", "equality-flip", [
      [1, "if (a === b) f();", "if (a !== b) f();"],
      [2, "const same = x != y;", "const same = x == y;"]
    ]);
  });
  it("leaves returned equality to return-equality", async () => {
    await expectRule("function f(a, b) {\n  return (a === b);\n}", "equality-flip", []);
  });
});

describe("boolean-literal (BOUNDARY_NEGATION)", () => {
  it("inverts boolean values", async () => {
    await expectRule("let found = false;\nmark(true);", "boolean-literal", [
      [1, "let found = false;", "let found = true;"],
      [2, "mark(true);", "mark(false);"]
    ]);
  });
  it("skips returns, bare loop conditions and TypeScript literal types", async () => {
    await expectRule("function f() {\n  while (true) break;\n  return true;\n}", "boolean-literal", []);
    await expectRule("let t: true = true;", "boolean-literal", [[1, "let t: true = true;", "let t: true = false;"]], "typescript");
  });
});

describe("nested-condition-negation (BOUNDARY_NEGATION)", () => {
  it("negates one part of a compound condition", async () => {
    await expectRule("if (a && b > 0) f();\nwhile (!done || (x)) g();", "nested-condition-negation", [
      [1, "if (a && b > 0) f();", "if (!a && b > 0) f();"],
      [1, "if (a && b > 0) f();", "if (a && !(b > 0)) f();"],
      [2, "while (!done || (x)) g();", "while (done || (x)) g();"],
      [2, "while (!done || (x)) g();", "while (!done || !(x)) g();"]
    ]);
  });
  it("skips simple conditions and logic outside conditions", async () => {
    await expectRule("if (a) f();\nconst c = a && b;", "nested-condition-negation", []);
  });
});

describe("return-wrong-variable (RETURN_TAMPER)", () => {
  it("returns another in-scope variable, nearest first", async () => {
    await expectRule("function f(a, b) {\n  const s = a + b;\n  return s;\n}", "return-wrong-variable", [
      [3, "return s;", "return b;"],
      [3, "return s;", "return a;"]
    ]);
    await expectRule("function g(a: number, b: number): number {\n  const s = a + b;\n  return s;\n}", "return-wrong-variable", [
      [3, "return s;", "return b;"],
      [3, "return s;", "return a;"]
    ], "typescript");
  });
  it("never picks variables out of scope, declared later, or in nested functions", async () => {
    const code = [
      "function g(xs) {",
      "  for (let i = 0; i < xs.length; i++) {}",
      "  let total = 0;",
      "  const h = () => { const inner = 1; return inner; };",
      "  return xs;",
      "  const late = 2;",
      "}"
    ].join("\n");
    const found = (await ofRule(code, "return-wrong-variable")).map(summary);
    expect(found).toEqual([[5, "return xs;", "return total;"]]); // not i, h (a function), inner or late
    await expectRule("function id(x) {\n  return x;\n}", "return-wrong-variable", []);
  });

  // Regression: incompatible candidates
  it("never returns a function- or class-valued variable instead", async () => {
    const code = [
      "function pick(xs) {",
      "  const byValue = (a, b) => a - b;",
      "  const helper = function () { return 1; };",
      "  const Box = class {};",
      "  const best = xs[0];",
      "  return best;",
      "}"
    ].join("\n");
    await expectRule(code, "return-wrong-variable", [[6, "return best;", "return xs;"]]);
  });

  it("leaves a deliberately returned function alone", async () => {
    await expectRule("function make(n) {\n  const add = x => x + n;\n  return add;\n}", "return-wrong-variable", []);
  });

  // Regression: parentheses must not hide a function or class value
  it("sees through parentheses around arrow functions, function expressions and class expressions", async () => {
    const code = [
      "function pick(xs) {",
      "  const byValue = ((a, b) => a - b);",
      "  const helper = (function () { return 1; });",
      "  const Box = ((class {}));",
      "  const best = xs[0];",
      "  return best;",
      "}"
    ].join("\n");
    await expectRule(code, "return-wrong-variable", [[6, "return best;", "return xs;"]]);
  });

  it("sees through TypeScript wrappers: as, satisfies, non-null and <T> assertions", async () => {
    const code = [
      "type Fn = (a: number) => number;",
      "function pick(xs: number[]): number {",
      "  const f = ((a: number) => a) as Fn;",
      "  const g = (function (a: number) { return a; }) satisfies Fn;",
      "  const h = f!;",
      "  const k = <Fn>(x => x);",
      "  let best = xs[0];",
      "  const other = 2;",
      "  return best;",
      "}"
    ].join("\n");
    await expectRule(code, "return-wrong-variable", [[9, "return best;", "return other;"]], "typescript");
  });

  it("never swaps in, or away from, declared functions and classes or their aliases", async () => {
    const code = [
      "function helper(a) { return a; }",
      "class Shape {}",
      "function pick(xs) {",
      "  function inner() { return 0; }",
      "  const h = helper;",
      "  const alias = h;",
      "  const S = Shape;",
      "  const best = xs[0];",
      "  return best;",
      "}",
      "function make() {",
      "  const k = 2;",
      "  function inner() { return k; }",
      "  return inner;",
      "}",
      "function outer() {",
      "  const k = 3;",
      "  return helper;",
      "}"
    ].join("\n");
    // pick: only xs; make and outer return functions on purpose, so nothing
    await expectRule(code, "return-wrong-variable", [[9, "return best;", "return xs;"]]);
  });

  // Regression: returned names that don't resolve to a local entry are never swapped
  it("skips module-level constants, module-level arrow functions, undefined and captured variables", async () => {
    await expectRule("const LABEL = 'max';\nfunction f(xs) {\n  let n = 0;\n  return LABEL;\n}", "return-wrong-variable", []);
    await expectRule("const handler = () => 0;\nfunction g(xs) {\n  let n = 0;\n  return handler;\n}", "return-wrong-variable", []);
    await expectRule("function h(xs) {\n  let n = 0;\n  return undefined;\n}", "return-wrong-variable", []);
    await expectRule("function outer() {\n  const k = 1;\n  return function () {\n    let n = 2;\n    return k;\n  };\n}", "return-wrong-variable", []);
    await expectRule("const LIMIT: number = 10;\nfunction t(xs: number[]): number {\n  let n: number = 0;\n  return LIMIT;\n}",
      "return-wrong-variable", [], "typescript");
  });

  it("a local variable that shadows a declared function's name is a normal value", async () => {
    const code = "function max(xs) { return xs[0]; }\nfunction pick(xs) {\n  let max = 0;\n  let best = xs[0];\n  return best;\n}";
    await expectRule(code, "return-wrong-variable", [[5, "return best;", "return max;"], [5, "return best;", "return xs;"]]);
  });

  it("the engine never hands out a function- or class-valued replacement (scripted verifier)", async () => {
    const code = [
      "function pick(xs) {",
      "  const byValue = ((a, b) => a - b);",
      "  const Box = (class {});",
      "  const best = xs[0];",
      "  return best;",
      "}"
    ].join("\n");
    const tests = [{ id: "tc-1", input: "[3]", expectedOutput: "3" }];
    const wrong = report({ status: "WRONG_ANSWER", failingTestCase: { input: "[3]", expectedOutput: "3", actualOutput: "x" } });
    const rules = V2_RULES.filter(r => r.ruleId === "return-wrong-variable");
    const verifier = scriptedVerifier([PASSED, wrong]);
    const { response, report: r } = await new BugInjectionEngine("javascript", tests, verifier, { rules }).generateBugWithReport(code);
    const handedOut = r.attempts.map(a => a.mutatedExpression);
    expect(handedOut).toEqual(["xs"]);
    expect(response.mutation?.mutatedLineText).toBe("  return xs;");
  });

  it("skips TypeScript variables whose declared type differs from the return type", async () => {
    const code = [
      "function g(xs: number[], label: string, n: number): number {",
      "  let best = xs[0];",
      "  return best;",
      "}"
    ].join("\n");
    await expectRule(code, "return-wrong-variable", [[3, "return best;", "return n;"]], "typescript");
  });

  it("skips JavaScript variables whose initial value is obviously another kind", async () => {
    const code = [
      "function count(xs) {",
      "  let n = 0;",
      "  const name = 'total';",
      "  const seen = [];",
      "  const done = false;",
      "  let other = 1;",
      "  return n;",
      "}"
    ].join("\n");
    await expectRule(code, "return-wrong-variable", [[7, "return n;", "return other;"], [7, "return n;", "return xs;"]]);
  });
});

describe("loop-bound-shift (OFF_BY_ONE)", () => {
  it("makes loops stop one step early", async () => {
    await expectRule([
      "for (let i = 0; i < n; i++) {}",
      "for (let i = n - 1; i >= 0; i--) {}",
      "for (let i = 0; i <= arr.length; i++) {}"
    ].join("\n"), "loop-bound-shift", [
      [1, "for (let i = 0; i < n; i++) {}", "for (let i = 0; i < n - 1; i++) {}"],
      [2, "for (let i = n - 1; i >= 0; i--) {}", "for (let i = n - 1; i >= 1; i--) {}"],
      [3, "for (let i = 0; i <= arr.length; i++) {}", "for (let i = 0; i <= arr.length - 1; i++) {}"]
    ]);
    await expectRule("for (let i = 0; i < n; i++) {}", "loop-bound-shift",
      [[1, "for (let i = 0; i < n; i++) {}", "for (let i = 0; i < n - 1; i++) {}"]], "typescript");
  });
  it("skips while loops, empty conditions and literal upper bounds", async () => {
    await expectRule("while (i < n) i++;\nfor (;;) break;\nfor (let i = 0; i < 10; i++) {}", "loop-bound-shift", []);
  });

  // Regression: the bound changes whichever side of the comparison it is on
  it("shifts the bound, not the counter, when the counter is on the right", async () => {
    await expectRule([
      "for (let i = 0; n > i; i++) {}",
      "for (let i = 0; arr.length >= i; i++) {}",
      "for (let i = n - 1; 0 <= i; i--) {}",
      "for (let i = hi; lo < i; i--) {}"
    ].join("\n"), "loop-bound-shift", [
      [1, "for (let i = 0; n > i; i++) {}", "for (let i = 0; n - 1 > i; i++) {}"],
      [2, "for (let i = 0; arr.length >= i; i++) {}", "for (let i = 0; arr.length - 1 >= i; i++) {}"],
      [3, "for (let i = n - 1; 0 <= i; i--) {}", "for (let i = n - 1; 1 <= i; i--) {}"],
      [4, "for (let i = hi; lo < i; i--) {}", "for (let i = hi; lo + 1 < i; i--) {}"]
    ]);
    await expectRule("for (let i = 0; n > i; i++) {}", "loop-bound-shift",
      [[1, "for (let i = 0; n > i; i++) {}", "for (let i = 0; n - 1 > i; i++) {}"]], "typescript");
  });

  it("raises an identifier lower bound when counting down with the counter on the left", async () => {
    await expectRule("for (let i = hi; i > lo; i--) {}", "loop-bound-shift",
      [[1, "for (let i = hi; i > lo; i--) {}", "for (let i = hi; i > lo + 1; i--) {}"]]);
  });

  it("skips conditions that don't compare the loop counter directly", async () => {
    await expectRule("for (let i = 0; i * 2 < n; i++) {}\nfor (let i = 0; j < n; i++) {}\nfor (let i = 0; 10 > i; i++) {}",
      "loop-bound-shift", []);
  });
});

describe("tiering", () => {
  it("puts every v1 candidate before any v2 candidate", async () => {
    const code = "function f(a, b) {\n  for (let i = 0; i < a; i++) {}\n  if (a > b && b === 1) return true;\n  return a;\n}";
    const parsed = await parseSource("javascript", code);
    if (!parsed.ok) throw new Error(parsed.message);
    const ordered = orderCandidates(findCandidates(parsed.source));
    parsed.source.dispose();
    const tiers = ordered.map(c => c.tier);
    expect(tiers).toContain(2);
    expect(tiers.indexOf(2)).toBe(tiers.lastIndexOf(1) + 1);
  });
});

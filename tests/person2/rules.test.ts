import { beforeAll, describe, expect, it } from "vitest";
import { parseSource } from "../../src/person2";
import { applyCandidate, checkMutatedSyntax, isSingleLineChange } from "../../src/person2/apply";
import { findCandidates, orderCandidates } from "../../src/person2/rules";
import type { AppliedMutation, MutationCandidate } from "../../src/person2/types";
import { mutationsOf, useInstalledGrammars } from "./helpers";

beforeAll(() => useInstalledGrammars());

// Expectations read as [ruleId, 1-indexed line, line before, line after]
const summary = (m: AppliedMutation) => [m.candidate.ruleId, m.brokenLine, m.originalLineText.trim(), m.mutatedLineText.trim()];

async function only(code: string, ruleId: string, language: "javascript" | "typescript" = "javascript") {
  return (await mutationsOf(language, code)).filter(m => m.candidate.ruleId === ruleId).map(summary);
}

describe("OFF_BY_ONE", () => {
  it("widens and narrows relational operators", async () => {
    const code = "function f(a, b) {\n  if (a < b) return 1;\n  if (a > b) return 2;\n  if (a <= b) return 3;\n  return a >= b;\n}";
    expect(await only(code, "relational-boundary")).toEqual([
      ["relational-boundary", 2, "if (a < b) return 1;", "if (a <= b) return 1;"],
      ["relational-boundary", 3, "if (a > b) return 2;", "if (a >= b) return 2;"],
      ["relational-boundary", 4, "if (a <= b) return 3;", "if (a < b) return 3;"],
      ["relational-boundary", 5, "return a >= b;", "return a > b;"]
    ]);
  });

  it("drops + 1 and length - 1", async () => {
    const code = "function f(xs, i) {\n  const j = i + 1;\n  return xs[xs.length - 1] + j;\n}";
    expect(await only(code, "plus-one-dropped")).toEqual([["plus-one-dropped", 2, "const j = i + 1;", "const j = i;"]]);
    expect(await only(code, "length-minus-one-dropped")).toEqual([
      ["length-minus-one-dropped", 3, "return xs[xs.length - 1] + j;", "return xs[xs.length] + j;"]
    ]);
  });

  it("doesn't drop + 1 from a compound left side", async () => {
    expect(await only("const k = a * b + 1;", "plus-one-dropped")).toEqual([]);
  });
});

describe("OPERATOR_FLIP", () => {
  it("flips && and ||", async () => {
    const code = "function f(a, b) {\n  return a && b || !a;\n}";
    const found = await only(code, "logical-and-or");
    expect(found).toContainEqual(["logical-and-or", 2, "return a && b || !a;", "return a || b || !a;"]);
    expect(found).toContainEqual(["logical-and-or", 2, "return a && b || !a;", "return a && b && !a;"]);
  });

  it("flips + to - (the old regex never replaced it) and - to +", async () => {
    const code = "function f(a, b) {\n  const s = a + b;\n  return s - 2;\n}";
    expect(await only(code, "additive-flip")).toEqual([
      ["additive-flip", 2, "const s = a + b;", "const s = a - b;"],
      ["additive-flip", 3, "return s - 2;", "return s + 2;"]
    ]);
  });

  it("leaves string concatenation alone", async () => {
    const code = 'const a = "x" + y;\nconst b = `t${y}` + z + 1;\nconst c = (n + "") + m;';
    expect(await only(code, "additive-flip")).toEqual([]);
  });

  it("swaps Math.min and Math.max", async () => {
    const code = "const lo = Math.min(a, b);\nconst hi = Math.max(a, b);\nconst other = min(a, b);";
    expect(await only(code, "min-max")).toEqual([
      ["min-max", 1, "const lo = Math.min(a, b);", "const lo = Math.max(a, b);"],
      ["min-max", 2, "const hi = Math.max(a, b);", "const hi = Math.min(a, b);"]
    ]);
  });
});

describe("RETURN_TAMPER", () => {
  it("flips returned booleans", async () => {
    const code = "function f(x) {\n  if (x) {\n    return true;\n  }\n  return false;\n}";
    expect(await only(code, "return-boolean")).toEqual([
      ["return-boolean", 3, "return true;", "return false;"],
      ["return-boolean", 5, "return false;", "return true;"]
    ]);
  });

  it("flips returned equality and shifts returned integers", async () => {
    const code = "function f(a, b) {\n  if (!a) return -1;\n  if (!b) return 0;\n  return a === b;\n}";
    expect(await only(code, "return-equality")).toEqual([["return-equality", 4, "return a === b;", "return a !== b;"]]);
    expect(await only(code, "return-integer")).toEqual([
      ["return-integer", 2, "if (!a) return -1;", "if (!a) return 0;"],
      ["return-integer", 3, "if (!b) return 0;", "if (!b) return 1;"]
    ]);
  });
});

describe("RETURN_TAMPER return-integer", () => {
  const code = [
    "function f(x) {",
    "  if (x === 1) return 5;",
    "  if (x === 2) return -2;",
    "  if (x === 3) return -1;",
    "  if (x === 4) return 1.5;",
    "  if (x === 5) return -x;",
    "  return 0;",
    "}"
  ].join("\n");

  it("shifts positive and negative integer returns by one, and skips the rest", async () => {
    expect(await only(code, "return-integer")).toEqual([
      ["return-integer", 2, "if (x === 1) return 5;", "if (x === 1) return 6;"],
      ["return-integer", 3, "if (x === 2) return -2;", "if (x === 2) return -1;"],
      ["return-integer", 4, "if (x === 3) return -1;", "if (x === 3) return 0;"],
      ["return-integer", 7, "return 0;", "return 1;"]
    ]);
  });

  it("produces mutants that re-parse as the expected node type", async () => {
    const mutations = (await mutationsOf("javascript", code)).filter(m => m.candidate.ruleId === "return-integer");
    expect(mutations.map(m => m.candidate.expectedType)).toEqual(["number", "unary_expression", "number", "number"]);
    for (const m of mutations) expect(await checkMutatedSyntax("javascript", m)).toEqual({ ok: true });
  });

  it("works on TypeScript too", async () => {
    const ts = "function g(n: number): number {\n  if (n < 0) return -3;\n  return 7;\n}";
    expect(await only(ts, "return-integer", "typescript")).toEqual([
      ["return-integer", 2, "if (n < 0) return -3;", "if (n < 0) return -2;"],
      ["return-integer", 3, "return 7;", "return 8;"]
    ]);
  });
});

describe("LOOP_INIT_SHIFT", () => {
  it("shifts integer loop starts by one", async () => {
    const code = "for (let i = 0; i < n; i++) {}\nfor (var j = 1, k = 0; j < n; j++) {}\nfor (i = 0; i < n; i++) {}\nfor (const x of xs) {}";
    expect(await only(code, "loop-init-shift")).toEqual([
      ["loop-init-shift", 1, "for (let i = 0; i < n; i++) {}", "for (let i = 1; i < n; i++) {}"],
      ["loop-init-shift", 2, "for (var j = 1, k = 0; j < n; j++) {}", "for (var j = 2, k = 0; j < n; j++) {}"],
      ["loop-init-shift", 2, "for (var j = 1, k = 0; j < n; j++) {}", "for (var j = 1, k = 1; j < n; j++) {}"],
      ["loop-init-shift", 3, "for (i = 0; i < n; i++) {}", "for (i = 1; i < n; i++) {}"]
    ]);
  });

  it("leaves non-loop assignments alone", async () => {
    expect(await only("let i = 0;\nwhile (i < 3) i++;", "loop-init-shift")).toEqual([]);
  });
});

describe("BOUNDARY_NEGATION", () => {
  it("adds and removes negation on conditions", async () => {
    const code = "if (ok) a();\nif (x < y) b();\nwhile (!done) c();\nconst v = flag ? 1 : 2;\nwhile (true) break;";
    expect(await only(code, "condition-negation")).toEqual([
      ["condition-negation", 1, "if (ok) a();", "if (!ok) a();"],
      ["condition-negation", 2, "if (x < y) b();", "if (!(x < y)) b();"],
      ["condition-negation", 3, "while (!done) c();", "while (done) c();"],
      ["condition-negation", 4, "const v = flag ? 1 : 2;", "const v = !flag ? 1 : 2;"]
    ]);
  });
});

describe("expression metadata (from the real syntax tree)", () => {
  /** The single mutation from `ruleId` whose edited expression starts as `from`. */
  async function one(code: string, ruleId: string, from: string, language: "javascript" | "typescript" = "javascript") {
    const found = (await mutationsOf(language, code)).filter(m => m.candidate.ruleId === ruleId && m.originalExpression === from);
    expect(found, `${ruleId} on ${from}`).toHaveLength(1);
    return found[0];
  }

  it("a growing edit nested in a compound condition", async () => {
    const m = await one("if (a && b > 0) f();", "nested-condition-negation", "b > 0");
    expect(m.mutatedExpression).toBe("!(b > 0)");
    expect(m.mutatedLineText).toBe("if (a && !(b > 0)) f();");
    expect(m.column).toBe(10);
  });

  it("a shrinking edit inside a larger expression", async () => {
    const m = await one("const y = arr[i + 1] * 2;", "plus-one-dropped", "i + 1");
    expect(m.mutatedExpression).toBe("i");
    expect(m.mutatedLineText).toBe("const y = arr[i] * 2;");
  });

  it("an operator-token edit reports the whole nested expression", async () => {
    const m = await one("const y = x * (a < b);", "relational-boundary", "a < b");
    expect(m.mutatedExpression).toBe("a <= b");
    expect(m.column).toBe("const y = x * (a ".length + 1); // the edit itself starts at the operator
  });

  it("a property edit reports the member expression", async () => {
    const m = await one("const y = Math.min(a, b) + 1;", "min-max", "Math.min");
    expect(m.mutatedExpression).toBe("Math.max");
    expect(m.mutatedLineText).toBe("const y = Math.max(a, b) + 1;");
  });

  it("non-ASCII text before the edit (Tree-sitter's UTF-8 offsets mapped to string indexes)", async () => {
    const code = 'const s = "héllo 😀 ünï"; const ok = a < b;\nconst t = "日本語"; if (x > y) z();';
    const first = await one(code, "relational-boundary", "a < b");
    expect(first.mutatedExpression).toBe("a <= b");
    expect(first.mutatedLineText).toBe('const s = "héllo 😀 ünï"; const ok = a <= b;');
    expect(first.column).toBe(code.indexOf("<") + 1);
    const second = await one(code, "condition-negation", "x > y");
    expect(second.brokenLine).toBe(2);
    expect(second.mutatedLineText).toBe('const t = "日本語"; if (!(x > y)) z();');
    expect(await checkMutatedSyntax("javascript", first)).toEqual({ ok: true });
    expect(await checkMutatedSyntax("javascript", second)).toEqual({ ok: true });
  });

  it("every candidate's expressions match the code around the edit", async () => {
    const code = 'function f(xs) {\n  const label = "Ω≈ç";\n  let best = xs[0];\n  for (let i = 1; i < xs.length; i++) {\n    if (xs[i] > best && i !== 0) best = xs[i];\n  }\n  return best;\n}';
    for (const m of await mutationsOf("javascript", code)) {
      const c = m.candidate;
      expect(code.slice(c.anchorStart, c.anchorEnd)).toBe(m.originalExpression);
      expect(c.anchorStart <= c.start && c.end <= c.anchorEnd).toBe(true);
      expect(m.mutatedCode.slice(0, c.anchorStart)).toBe(code.slice(0, c.anchorStart));
      expect(m.mutatedCode.slice(c.anchorStart + m.mutatedExpression.length)).toBe(code.slice(c.anchorEnd));
    }
  });
});

describe("candidate safety", () => {
  it("never touches comments or strings", async () => {
    const code = '// if (a < b && c) return true;\nconst s = "i < n && x + 1";\n/* return false; */\nconst r = /a+b/;';
    expect(await mutationsOf("javascript", code)).toEqual([]);
  });

  it("every candidate changes exactly one line, keeps the rest and re-parses", async () => {
    const code = [
      "/** Two-pointer pair sum */",
      "function hasPair(nums: number[], target: number): boolean {",
      "  let lo = 0, hi = nums.length - 1; // ends",
      "  for (let step = 0; step < nums.length && lo < hi; step++) {",
      "    const sum = nums[lo] + nums[hi];",
      "    if (sum === target) return true;",
      "    if (sum < target) lo = lo + 1; else hi = Math.max(lo, hi - 1);",
      "  }",
      "  return false;",
      "}"
    ].join("\n");
    const mutations = await mutationsOf("typescript", code);
    expect(new Set(mutations.map(m => m.candidate.ruleApplied))).toEqual(
      new Set(["OFF_BY_ONE", "OPERATOR_FLIP", "RETURN_TAMPER", "LOOP_INIT_SHIFT", "BOUNDARY_NEGATION"]));
    const before = code.split("\n");
    for (const m of mutations) {
      const after = m.mutatedCode.split("\n");
      expect(isSingleLineChange(before, after, m.brokenLine)).toBe(true);
      expect(before[m.brokenLine - 1]).toBe(m.originalLineText);
      expect(after[m.brokenLine - 1]).toBe(m.mutatedLineText);
      expect(await checkMutatedSyntax("typescript", m)).toEqual({ ok: true });
    }
  });

  it("orders candidates round-robin by category, deterministically", async () => {
    const code = "function f(a, b) {\n  for (let i = 0; i < a; i++) {}\n  if (a > b) return true;\n  return a + b;\n}";
    const parsed = await parseSource("javascript", code);
    if (!parsed.ok) throw new Error(parsed.message);
    const once = orderCandidates(findCandidates(parsed.source));
    const twice = orderCandidates(findCandidates(parsed.source));
    parsed.source.dispose();
    expect(once).toEqual(twice);
    expect(once.slice(0, 5).map(c => c.ruleApplied)).toEqual(
      ["OFF_BY_ONE", "OPERATOR_FLIP", "RETURN_TAMPER", "LOOP_INIT_SHIFT", "BOUNDARY_NEGATION"]);
  });

  it("rejects an edit that breaks syntax or regroups operators", async () => {
    const code = "const x = a + b * c;";
    const mul = code.indexOf("*");
    const base: MutationCandidate = {
      ruleApplied: "OPERATOR_FLIP", ruleId: "test", start: mul, end: mul + 1, replacement: "+",
      anchorStart: code.indexOf("b"), anchorEnd: code.lastIndexOf("c") + 1, expectedType: "binary_expression", description: ""
    };
    // `a + b + c` parses as (a + b) + c: no node spans "b + c" any more
    const regrouped = applyCandidate(code, base)!;
    expect(await checkMutatedSyntax("javascript", regrouped)).toMatchObject({ ok: false });
    const broken = applyCandidate(code, { ...base, replacement: ")" })!;
    expect(await checkMutatedSyntax("javascript", broken)).toMatchObject({ ok: false });
  });

  it("refuses candidates whose anchor doesn't contain the edit", () => {
    const code = "const x = a + b * c;";
    const mul = code.indexOf("*");
    const base: MutationCandidate = {
      ruleApplied: "OPERATOR_FLIP", ruleId: "test", start: mul, end: mul + 1, replacement: "-",
      anchorStart: code.indexOf("b"), anchorEnd: code.lastIndexOf("c") + 1, expectedType: "binary_expression", description: ""
    };
    expect(applyCandidate(code, base)).not.toBeNull();
    // anchor ends before the edit
    expect(applyCandidate(code, { ...base, anchorStart: code.indexOf("a"), anchorEnd: code.indexOf("a") + 1 })).toBeNull();
    // anchor starts after the edit
    expect(applyCandidate(code, { ...base, anchorStart: mul + 2, anchorEnd: code.length - 1 })).toBeNull();
    // anchor overlaps only part of the edit
    expect(applyCandidate(code, { ...base, end: mul + 3, replacement: "-", anchorStart: code.indexOf("b"), anchorEnd: mul + 1 })).toBeNull();
    // anchor beyond the code
    expect(applyCandidate(code, { ...base, anchorEnd: code.length + 5 })).toBeNull();
  });

  it("refuses multi-line edits", () => {
    const code = "a < b;\nc;";
    const c: MutationCandidate = {
      ruleApplied: "OFF_BY_ONE", ruleId: "test", start: 2, end: 3, replacement: "<\n", anchorStart: 0, anchorEnd: 5,
      expectedType: "binary_expression", description: ""
    };
    expect(applyCandidate(code, c)).toBeNull();
  });
});

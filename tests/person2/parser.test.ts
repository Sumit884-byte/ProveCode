import { beforeAll, describe, expect, it } from "vitest";
import { parseSource } from "../../src/person2";
import { findFirst } from "../../src/person2/parser";
import { useInstalledGrammars } from "./helpers";

beforeAll(() => useInstalledGrammars());

describe("Tree-sitter parsing", () => {
  it("parses JavaScript into a real syntax tree", async () => {
    const code = "function add(a, b) {\n  return a + b;\n}";
    const parsed = await parseSource("javascript", code);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const { root } = parsed.source;
    expect(root.type).toBe("program");
    const fn = findFirst(root, n => n.type === "function_declaration")!;
    expect(fn.childForFieldName("name")?.text).toBe("add");
    const plus = findFirst(root, n => n.type === "binary_expression")!;
    expect(plus.childForFieldName("operator")?.type).toBe("+");
    expect(plus.startPosition.row + 1).toBe(2); // 1-indexed line 2
    expect(code.slice(parsed.source.start(plus), parsed.source.end(plus))).toBe("a + b");
    parsed.source.dispose();
  });

  it("parses TypeScript with types, and generics aren't comparisons", async () => {
    const code = "function f<T>(xs: Array<T>, n: number): T[] {\n  const m = new Map<string, number>();\n  if (n < 2) return xs;\n  return xs;\n}";
    const parsed = await parseSource("typescript", code);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const comparisons: string[] = [];
    const walk = (n: import("../../src/person2/types").SyntaxNode) => {
      if (n.type === "binary_expression") comparisons.push(n.text);
      n.children.forEach(c => c && walk(c));
    };
    walk(parsed.source.root);
    expect(comparisons).toEqual(["n < 2"]);
    parsed.source.dispose();
  });

  it("refuses code with a syntax error and says where", async () => {
    const parsed = await parseSource("javascript", "function f(a) {\n  return a +;\n}");
    expect(parsed).toMatchObject({ ok: false, reason: "SYNTAX_ERROR" });
    if (!parsed.ok) expect(parsed.message).toMatch(/line 2/);
  });

  it("reports languages without a grammar as unsupported", async () => {
    for (const language of ["python", "java", "cpp"] as const) {
      expect(await parseSource(language, "x = 1")).toMatchObject({ ok: false, reason: "UNSUPPORTED_LANGUAGE" });
    }
  });

  it("maps node positions to string indexes past non-ASCII text", async () => {
    const code = 'const s = "héllo 😀"; // ünïcode\nconst k = s.length - 1;';
    const parsed = await parseSource("javascript", code);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const minus = findFirst(parsed.source.root, n => n.type === "binary_expression")!;
    expect(code.slice(parsed.source.start(minus), parsed.source.end(minus))).toBe("s.length - 1");
    parsed.source.dispose();
  });
});

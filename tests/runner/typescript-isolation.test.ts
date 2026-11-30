// TypeScript-only "Duplicate identifier 'Cashier'": the run's code and the
// editor's own model are compiled in ONE TypeScript program (Monaco's
// worker). These tests rebuild that situation with the real `typescript`
// package: a language service holding an "editor" file and a "run" file,
// with the compiler options configureTypeScript() sets. Monaco itself can't
// run in Node, so compileTypeScript() is exercised through this stand-in;
// the isolation and stripping functions are the production ones.

import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isModuleSource, isolateTypeScript, stripModuleMarker } from "../../src/runner/tsIsolation";

// Same options as configureTypeScript() in src/runner/typescript.ts
const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2020,
  lib: ["lib.es2022.d.ts"],
  module: ts.ModuleKind.CommonJS,
  allowNonTsExtensions: true,
  strict: false,
  noImplicitAny: false,
  newLine: ts.NewLineKind.LineFeed
};

/** A TypeScript program holding the editor's model and one run model, like Monaco's worker. */
function sharedProgram(files: Record<string, string>) {
  const host: ts.LanguageServiceHost = {
    getScriptFileNames: () => Object.keys(files),
    getScriptVersion: () => "1",
    getScriptSnapshot: name => {
      const text = files[name] ?? (ts.sys.fileExists(name) ? ts.sys.readFile(name) : undefined);
      return text == null ? undefined : ts.ScriptSnapshot.fromString(text);
    },
    getCurrentDirectory: () => "/",
    getCompilationSettings: () => OPTIONS,
    getDefaultLibFileName: options => ts.getDefaultLibFilePath(options),
    fileExists: name => name in files || ts.sys.fileExists(name),
    readFile: name => files[name] ?? ts.sys.readFile(name)
  };
  return ts.createLanguageService(host, ts.createDocumentRegistry());
}

const EDITOR = "/editor-model.ts";
const RUN = "/run-1.ts";

/** What compileTypeScript() does, against a program that also contains the editor's code. */
function compileBesideEditor(code: string, editorCode: string, isolate = true) {
  const isolated = isolate ? isolateTypeScript(code) : { source: code, marked: false, ownStrict: false };
  const service = sharedProgram({ [EDITOR]: editorCode, [RUN]: isolated.source });
  const diagnostics = [...service.getSyntacticDiagnostics(RUN), ...service.getSemanticDiagnostics(RUN)];
  if (diagnostics.length) {
    return { ok: false as const, codes: diagnostics.map(d => d.code), errors: diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, "\n")) };
  }
  const js = service.getEmitOutput(RUN).outputFiles.find(f => f.name.endsWith(".js"))!.text;
  return { ok: true as const, js: stripModuleMarker(js, isolated) };
}

/** The same code compiled alone, as a plain script: the output the runner always got before. */
function compileAlone(code: string): string {
  const service = sharedProgram({ [RUN]: code });
  return service.getEmitOutput(RUN).outputFiles.find(f => f.name.endsWith(".js"))!.text;
}

const CASHIER = [
  "class Cashier {",
  "    private n: number;",
  "    private discount: number;",
  "    private count = 0;",
  "    private price = new Map<number, number>();",
  "    constructor(n: number, discount: number, products: number[], prices: number[]) {",
  "        this.n = n;",
  "        this.discount = discount;",
  "        products.forEach((p, i) => this.price.set(p, prices[i]));",
  "    }",
  "    getBill(product: number[], amount: number[]): number {",
  "        this.count++;",
  "        let bill = 0;",
  "        for (let i = 0; i < product.length; i++) bill += this.price.get(product[i])! * amount[i];",
  "        return this.count % this.n === 0 ? bill * (100 - this.discount) / 100 : bill;",
  "    }",
  "}"
].join("\n");

const FIND_MAX = "function findMax(arr: number[]): number {\n  let max = arr[0];\n  for (let i = 1; i < arr.length; i++) {\n    if (arr[i] > max) max = arr[i];\n  }\n  return max;\n}";

describe("root cause: the run model and the editor model share one global scope", () => {
  it("REPRODUCES the bug without isolation: Duplicate identifier 'Cashier' on line 1", () => {
    const result = compileBesideEditor(CASHIER, CASHIER, false);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.codes).toContain(2300);
    expect(result.errors).toContain("Duplicate identifier 'Cashier'.");
  });

  // Duplicate *functions* behave differently from classes. TypeScript checks a
  // function symbol only while checking its FIRST declaration, and reports
  // TS2393 from there. Here (and in Monaco, where the editor model is created
  // first) that is the editor's file. So checking only the run file reports
  // nothing; checking the editor's file reports the collision. A duplicate
  // class, by contrast, is reported when global symbols are merged, which is
  // why the Cashier error appears in the run file however it's checked.
  it("top-level functions: not reported for the run file alone, but reported from the editor's file", () => {
    const codes = (service: ts.LanguageService, file: string) => service.getSemanticDiagnostics(file).map(d => d.code);

    const runFirst = sharedProgram({ [EDITOR]: FIND_MAX, [RUN]: FIND_MAX });
    expect(codes(runFirst, RUN)).toEqual([]); // what the run model sees when it's checked first
    expect(compileBesideEditor(FIND_MAX, FIND_MAX, false).ok).toBe(true);

    const editorFirst = sharedProgram({ [EDITOR]: FIND_MAX, [RUN]: FIND_MAX });
    expect(codes(editorFirst, EDITOR)).toContain(2393); // "Duplicate function implementation."
    expect(codes(editorFirst, RUN)).toContain(2393);   // once the editor's file has been checked

    // A class collision doesn't depend on the order
    const classes = sharedProgram({ [EDITOR]: CASHIER, [RUN]: CASHIER });
    expect(codes(classes, RUN)).toContain(2300);
    expect(codes(classes, EDITOR)).toContain(2300);
  });

  it("with isolation, neither file reports a function or class collision, in either order", () => {
    for (const code of [FIND_MAX, CASHIER]) {
      for (const order of ["editor", "run"] as const) {
        const service = sharedProgram({ [EDITOR]: code, [RUN]: isolateTypeScript(code).source });
        const files = order === "editor" ? [EDITOR, RUN] : [RUN, EDITOR];
        for (const file of files) expect(service.getSemanticDiagnostics(file).map(d => d.code), `${file} (${order} first)`).toEqual([]);
      }
    }
  });

  it("compiled alone, the same code is fine: only the second file causes it", () => {
    expect(compileBesideEditor(CASHIER, "", false).ok).toBe(true);
  });
});

describe("fix: the run model is a module with its own scope", () => {
  it("a valid Cashier compiles beside the editor's identical Cashier", () => {
    expect(compileBesideEditor(CASHIER, CASHIER)).toMatchObject({ ok: true });
  });

  it("a top-level function compiles beside the editor's copy", () => {
    expect(compileBesideEditor(FIND_MAX, FIND_MAX)).toMatchObject({ ok: true });
  });

  it("the emitted JavaScript is exactly what a plain script gives: no \"use strict\", no exports", () => {
    for (const code of [CASHIER, FIND_MAX]) {
      const result = compileBesideEditor(code, code);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.js).toBe(compileAlone(code));
      expect(result.js).not.toMatch(/use strict|exports|export \{\}/);
    }
  });

  it("real duplicates inside the learner's own code are still reported", () => {
    const twice = `${CASHIER}\n${CASHIER}`;
    const result = compileBesideEditor(twice, twice);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toContain("Duplicate identifier 'Cashier'.");

    // Both function bodies are in the run file now, so its first declaration is checked there
    const functionsTwice = `${FIND_MAX}\n${FIND_MAX}`;
    const functions = compileBesideEditor(functionsTwice, functionsTwice);
    expect(functions.ok).toBe(false);
    if (!functions.ok) {
      expect(functions.codes).toContain(2393);
      expect(functions.errors).toContain("Duplicate function implementation.");
    }
  });

  it("overload signatures with one implementation are not duplicates", () => {
    const overloads = [
      "function pick(a: number): number;",
      "function pick(a: string): string;",
      "function pick(a: any): any { return a; }"
    ].join("\n");
    expect(compileBesideEditor(overloads, overloads)).toMatchObject({ ok: true });
  });

  it("type errors are still reported, on the learner's own line numbers", () => {
    const service = sharedProgram({ [EDITOR]: "", [RUN]: isolateTypeScript("let x: number = 1;\nx = 'no';").source });
    const [d] = service.getSemanticDiagnostics(RUN);
    expect(d.code).toBe(2322);
    expect(ts.getLineAndCharacterOfPosition(d.file!, d.start!).line + 1).toBe(2);
  });

  it("keeps the learner's own \"use strict\"", () => {
    const code = '"use strict";\nfunction f(): number { return 1; }';
    const result = compileBesideEditor(code, code);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.js.startsWith('"use strict";')).toBe(true);
  });

  it("leaves code that is already a module alone", () => {
    expect(isModuleSource("export class A {}")).toBe(true);
    expect(isModuleSource("import x from 'y';")).toBe(true);
    expect(isModuleSource("const m = import('x');\nconst u = import.meta;")).toBe(false);
    expect(isModuleSource(CASHIER)).toBe(false);
    expect(isolateTypeScript("export const a = 1;")).toEqual({ source: "export const a = 1;", marked: false, ownStrict: false });
    expect(stripModuleMarker('"use strict";\nx;', { marked: false, ownStrict: false })).toBe('"use strict";\nx;');
  });
});

// ----------------------------------------------------------------------------
// End to end: runTests() with TypeScript, where compileTypeScript is the
// shared-program stand-in above (the editor holds the same code, as it does
// when the learner submits). Executed for real by Node (not Piston).
// ----------------------------------------------------------------------------

const editor = vi.hoisted(() => ({ code: "" }));
vi.mock("../../src/runner/typescript", async () => {
  const mod = await import("./typescript-isolation.stand-in");
  return { compileTypeScript: async (code: string) => mod.compileLikeMonaco(code, editor.code) };
});

describe("Cashier really runs (TypeScript)", () => {
  let executor: { restore: () => void } | null = null;
  afterEach(() => { executor?.restore(); executor = null; });

  it("a valid TypeScript Cashier submission compiles and passes the LeetCode example", async () => {
    const { installLocalNodeExecutor } = await import("../person2/helpers");
    const { runTests } = await import("../../src/runner/run");
    executor = installLocalNodeExecutor();
    editor.code = CASHIER; // what the editor shows while the same code is submitted
    const meta = {
      classname: "Cashier",
      ctorParams: [{ name: "n", type: "integer" }, { name: "discount", type: "integer" },
        { name: "products", type: "integer[]" }, { name: "prices", type: "integer[]" }],
      methods: [{ name: "getBill", params: [{ name: "product", type: "integer[]" }, { name: "amount", type: "integer[]" }], return: { type: "double" } }]
    };
    const ops = '["Cashier","getBill","getBill","getBill","getBill","getBill","getBill","getBill"]';
    const args = "[[3,50,[1,2,3,4,5,6,7],[100,200,300,400,300,200,100]],[[1,2],[1,2]],[[3,7],[10,10]],[[1,2,3,4,5,6,7],[1,1,1,1,1,1,1]],[[4],[10]],[[7,3],[10,10]],[[7,5,3,1,6,4,2],[10,10,10,9,9,9,7]],[[2,3,5],[5,3,2]]]";
    const expected = "[null,500.0,4000.0,800.0,4000.0,4000.0,7350.0,2500.0]";
    const result = await runTests("typescript", CASHIER, meta, [[ops, args]],
      [{ id: "tc-1", input: `${ops}\n${args}`, expectedOutput: expected }]);
    expect(result.message).toBeNull();
    expect(result.verdict).toBe("Accepted");
    expect(result.cases[0].output).toBe("[null,500,4000,800,4000,4000,7350,2500]");
  }, 30_000);
});

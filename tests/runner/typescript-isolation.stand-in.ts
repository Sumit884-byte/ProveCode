// Stand-in for compileTypeScript() in Node: the same steps as
// src/runner/typescript.ts (isolate, check, emit, strip), but with the real
// `typescript` package instead of Monaco's worker, and with the editor's
// code in the same program, as Monaco has it.

import ts from "typescript";
import { isolateTypeScript, stripModuleMarker } from "../../src/runner/tsIsolation";

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2020,
  lib: ["lib.es2022.d.ts"],
  module: ts.ModuleKind.CommonJS,
  allowNonTsExtensions: true,
  strict: false,
  noImplicitAny: false,
  newLine: ts.NewLineKind.LineFeed
};

// Like LEETCODE_TYPES in src/runner/typescript.ts (only what Node needs here)
const LEETCODE_TYPES = "declare const console: { log(...data: any[]): void };";

export function compileLikeMonaco(code: string, editorCode: string): { ok: true; js: string } | { ok: false; errors: string } {
  const isolated = isolateTypeScript(code);
  const files: Record<string, string> = {
    "/editor-model.ts": editorCode,
    "/run.ts": isolated.source,
    "/leetcode-types.d.ts": LEETCODE_TYPES
  };
  const service = ts.createLanguageService({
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
  }, ts.createDocumentRegistry());
  const diagnostics = [...service.getSyntacticDiagnostics("/run.ts"), ...service.getSemanticDiagnostics("/run.ts")];
  if (diagnostics.length) {
    return { ok: false, errors: diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, "\n")).join("\n") };
  }
  const js = service.getEmitOutput("/run.ts").outputFiles.find(f => f.name.endsWith(".js"))!.text;
  return { ok: true, js: stripModuleMarker(js, isolated) };
}

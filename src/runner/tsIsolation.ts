// ============================================================================
// Keep a TypeScript run's declarations out of the global scope.
//
// Monaco has one TypeScript program per worker, holding every TypeScript
// model: the editor's own model AND the temporary model each run compiles
// (typescript.ts). A file without import/export is a global script, so the
// learner's `class Cashier` in the editor and the same class in the run
// model are two global declarations of one name: TS2300 "Duplicate
// identifier 'Cashier'" (TS2393 for functions). Making the run model a
// module gives it its own scope; the editor model is left alone.
//
// The module marker is appended (so line numbers in errors don't move), and
// the two lines TypeScript emits only because of it are removed again, so
// the JavaScript is the same as before: no "use strict" is added and no
// `exports` object is needed (the browser runner doesn't have one).
// ============================================================================

const MARKER = "\nexport {};\n";

/** Already a module: any top-level import or export statement. */
export function isModuleSource(code: string): boolean {
  return /^[ \t]*(import|export)\b(?![ \t]*[(.])/m.test(code);
}

export interface IsolatedSource {
  source: string;
  /** A module marker was appended (and must be stripped from the output) */
  marked: boolean;
  /** The learner's own code starts with "use strict", so the output keeps it */
  ownStrict: boolean;
}

/** The source to type-check and compile, and whether a marker was added. */
export function isolateTypeScript(code: string): IsolatedSource {
  const ownStrict = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*(["'])use strict\1/.test(code);
  return isModuleSource(code)
    ? { source: code, marked: false, ownStrict }
    : { source: code + MARKER, marked: true, ownStrict };
}

/**
 * Remove exactly what the marker made TypeScript emit: CommonJS adds a
 * "use strict" prologue (unless the code had its own) and the __esModule
 * flag; ES module output keeps `export {};`. Nothing else is touched.
 */
export function stripModuleMarker(js: string, isolated: Pick<IsolatedSource, "marked" | "ownStrict">): string {
  if (!isolated.marked) return js;
  const withoutPrologue = isolated.ownStrict ? js : js.replace(/^"use strict";\r?\n/, "");
  return withoutPrologue
    .replace(/^Object\.defineProperty\(exports, "__esModule", \{ value: true \}\);\r?\n/m, "")
    .replace(/\r?\nexport \{\};\s*$/, "\n");
}

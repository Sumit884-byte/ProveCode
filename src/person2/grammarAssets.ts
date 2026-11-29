// ============================================================================
// Browser locations of the Tree-sitter runtime and grammar WASM files.
// Vite copies each file into the build and gives its URL. Loaded lazily by
// parser.ts so the main bundle doesn't carry them. Node (tests) passes file
// paths or bytes to configureGrammarAssets() instead.
// ============================================================================

import runtimeWasm from "web-tree-sitter/tree-sitter.wasm?url";
import javascriptWasm from "tree-sitter-javascript/tree-sitter-javascript.wasm?url";
import typescriptWasm from "tree-sitter-typescript/tree-sitter-typescript.wasm?url";
import type { GrammarAssets } from "./parser";

export const BROWSER_GRAMMAR_ASSETS: GrammarAssets = {
  runtimeWasm,
  grammars: {
    javascript: javascriptWasm,
    typescript: typescriptWasm
  }
};

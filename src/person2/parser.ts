// ============================================================================
// Tree-sitter parsing (web-tree-sitter, WASM). Turns source code into a real
// syntax tree and refuses code with syntax errors. Language-specific details
// (which grammar, where its WASM lives) stay in this file and
// grammarAssets.ts; the rules only see SyntaxNode.
// ============================================================================

import type { SupportedLanguage } from "../contracts";
import type { GrammarId, ParseResult, ParsedSource, SyntaxNode } from "./types";

/** Where to find the WASM files: URLs in the browser, paths or bytes in Node. */
export interface GrammarAssets {
  /** tree-sitter.wasm (URL, path or bytes); omit to let web-tree-sitter find it next to its JS */
  runtimeWasm?: string | Uint8Array;
  grammars: Record<GrammarId, string | Uint8Array>;
}

/** Languages with a working grammar and rules. Others fall back. */
const GRAMMAR_FOR: Partial<Record<SupportedLanguage, GrammarId>> = {
  javascript: "javascript",
  typescript: "typescript"
};

export const AST_LANGUAGES = Object.keys(GRAMMAR_FOR) as SupportedLanguage[];

/** Larger inputs aren't worth parsing for a Bug Hunt. */
const MAX_SOURCE_CHARS = 100_000;

export function grammarFor(language: SupportedLanguage): GrammarId | null {
  return GRAMMAR_FOR[language] ?? null;
}

// Minimal view of web-tree-sitter's API, so this file only touches what it uses
interface TsTree { rootNode: SyntaxNode; delete(): void }
interface TsParser { setLanguage(language: unknown): unknown; parse(code: string): TsTree | null }

interface Runtime {
  /** Whether node indexes are UTF-8 byte offsets (else UTF-16 string indexes) */
  byteIndexes: boolean | null;
  parsers: Map<GrammarId, Promise<TsParser>>;
  createParser(grammar: GrammarId): Promise<TsParser>;
}

let configuredAssets: GrammarAssets | null = null;
let runtime: Promise<Runtime> | null = null;

/** Use these WASM files instead of the bundled browser URLs (tests, Node). */
export function configureGrammarAssets(assets: GrammarAssets): void {
  configuredAssets = assets;
  runtime = null;
}

async function loadRuntime(): Promise<Runtime> {
  const assets = configuredAssets ?? (await import("./grammarAssets")).BROWSER_GRAMMAR_ASSETS;
  const { Parser, Language } = await import("web-tree-sitter");
  const wasm = assets.runtimeWasm;
  const moduleOptions = wasm instanceof Uint8Array
    ? { wasmBinary: wasm }
    : wasm
      ? { locateFile: (name: string, prefix: string) => (name.endsWith(".wasm") ? wasm : prefix + name) }
      : undefined;
  await Parser.init(moduleOptions as Parameters<typeof Parser.init>[0]);
  const rt: Runtime = {
    byteIndexes: null,
    parsers: new Map(),
    async createParser(grammar) {
      const language = await Language.load(assets.grammars[grammar]);
      const parser = new Parser();
      parser.setLanguage(language);
      return parser as unknown as TsParser;
    }
  };
  return rt;
}

async function parserFor(grammar: GrammarId): Promise<{ parser: TsParser; rt: Runtime }> {
  if (!runtime) {
    runtime = loadRuntime();
    runtime.catch(() => { runtime = null; }); // allow a retry after a failed load
  }
  const rt = await runtime;
  let parser = rt.parsers.get(grammar);
  if (!parser) {
    parser = rt.createParser(grammar);
    rt.parsers.set(grammar, parser);
    parser.catch(() => rt.parsers.delete(grammar));
  }
  const ready = await parser;
  if (rt.byteIndexes === null) rt.byteIndexes = probeByteIndexes(ready);
  return { parser: ready, rt };
}

/**
 * web-tree-sitter 0.25 reports UTF-8 byte offsets; older releases reported
 * UTF-16 indexes. Parse a tiny non-ASCII program once to find out which.
 */
function probeByteIndexes(parser: TsParser): boolean {
  const probe = '"\u00e9";1';
  const tree = parser.parse(probe);
  try {
    const number = tree ? findFirst(tree.rootNode, n => n.type === "number") : null;
    if (!number) return true;
    return number.startIndex !== probe.indexOf("1");
  } finally {
    tree?.delete();
  }
}

/** Map UTF-8 byte offsets to string indexes. */
function byteToIndexMap(code: string): Uint32Array {
  const bytes = new TextEncoder().encode(code).length;
  const map = new Uint32Array(bytes + 1);
  let byte = 0;
  for (let i = 0; i < code.length;) {
    const cp = code.codePointAt(i)!;
    const units = cp > 0xffff ? 2 : 1;
    const size = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    for (let b = 0; b < size; b++) map[byte + b] = i;
    byte += size;
    i += units;
  }
  map[byte] = code.length;
  return map;
}

export function findFirst(node: SyntaxNode, test: (n: SyntaxNode) => boolean): SyntaxNode | null {
  if (test(node)) return node;
  for (const child of node.children) {
    const found = child && findFirst(child, test);
    if (found) return found;
  }
  return null;
}

/** Parse code into a Tree-sitter syntax tree. Never throws. */
export async function parseSource(language: SupportedLanguage, code: string): Promise<ParseResult> {
  const grammar = grammarFor(language);
  if (!grammar) {
    return { ok: false, reason: "UNSUPPORTED_LANGUAGE", message: `No Tree-sitter grammar is set up for ${language}.` };
  }
  if (code.length > MAX_SOURCE_CHARS) {
    return { ok: false, reason: "UNSUPPORTED_LANGUAGE", message: `The code is longer than ${MAX_SOURCE_CHARS} characters.` };
  }

  let parser: TsParser, rt: Runtime;
  try {
    ({ parser, rt } = await parserFor(grammar));
  } catch (err) {
    return { ok: false, reason: "PARSER_UNAVAILABLE", message: `Tree-sitter couldn't load: ${(err as Error)?.message ?? err}` };
  }

  let tree: TsTree | null;
  try {
    tree = parser.parse(code);
  } catch (err) {
    return { ok: false, reason: "PARSER_UNAVAILABLE", message: `Tree-sitter failed: ${(err as Error)?.message ?? err}` };
  }
  if (!tree) return { ok: false, reason: "PARSER_UNAVAILABLE", message: "Tree-sitter returned no tree." };

  const root = tree.rootNode;
  if (root.hasError) {
    const bad = findFirst(root, n => n.type === "ERROR" || n.isMissing);
    const where = bad ? ` at line ${bad.startPosition.row + 1}` : "";
    tree.delete();
    return { ok: false, reason: "SYNTAX_ERROR", message: `The code has a syntax error${where}.` };
  }

  const map = rt.byteIndexes && /[^\x00-\x7f]/.test(code) ? byteToIndexMap(code) : null;
  const toIndex = (offset: number) => (map ? map[Math.min(offset, map.length - 1)] : offset);
  const owned = tree;
  const source: ParsedSource = {
    language,
    grammar,
    code,
    root,
    start: node => toIndex(node.startIndex),
    end: node => toIndex(node.endIndex),
    dispose: () => owned.delete()
  };
  return { ok: true, source };
}

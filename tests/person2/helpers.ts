// Test helpers for Person 2. Two kinds of execution are used, and they are
// kept apart on purpose:
//   - scriptedVerifier(): returns reports chosen by the test, to exercise the
//     engine's decisions (retries, fallback). It proves nothing about code.
//   - installLocalNodeExecutor(): answers runTests()' /api/run request by
//     really running the generated program with Node in a child process.
//     This is real execution of the real harness, but it is NOT Piston.

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configureGrammarAssets, parseSource } from "../../src/person2";
import { applyCandidate } from "../../src/person2/apply";
import { findCandidates } from "../../src/person2/rules";
import type { AppliedMutation, ExecutionReport, MutationVerifier } from "../../src/person2/types";
import type { SupportedLanguage } from "../../src/contracts";

const require = createRequire(import.meta.url);

/** Point the parser at the installed WASM files (Node has no Vite URLs). */
export function useInstalledGrammars(): void {
  configureGrammarAssets({
    runtimeWasm: new Uint8Array(readFileSync(require.resolve("web-tree-sitter/tree-sitter.wasm"))),
    grammars: {
      javascript: new Uint8Array(readFileSync(require.resolve("tree-sitter-javascript/tree-sitter-javascript.wasm"))),
      typescript: new Uint8Array(readFileSync(require.resolve("tree-sitter-typescript/tree-sitter-typescript.wasm")))
    }
  });
}

/** Every candidate in `code`, applied. */
export async function mutationsOf(language: SupportedLanguage, code: string): Promise<AppliedMutation[]> {
  const parsed = await parseSource(language, code);
  if (!parsed.ok) throw new Error(parsed.message);
  try {
    return findCandidates(parsed.source)
      .map(c => applyCandidate(code, c))
      .filter((m): m is AppliedMutation => m !== null);
  } finally {
    parsed.source.dispose();
  }
}

export const PASSED: ExecutionReport = { status: "PASSED", failingTestCase: null, passedCount: 3, totalCount: 3, message: null };

export function report(partial: Partial<ExecutionReport>): ExecutionReport {
  return { ...PASSED, passedCount: 0, ...partial };
}

/** Returns the given reports in order (the last repeats). Records the code it was asked to run. */
export function scriptedVerifier(reports: ExecutionReport[]): MutationVerifier & { calls: string[] } {
  const calls: string[] = [];
  const fn = (async (code: string) => {
    calls.push(code);
    return reports[Math.min(calls.length - 1, reports.length - 1)];
  }) as MutationVerifier & { calls: string[] };
  fn.calls = calls;
  return fn;
}

// ----------------------------------------------------------------------------
// Local Node executor in place of Piston
// ----------------------------------------------------------------------------

const MAX_OUTPUT = 1_000_000;

interface LocalRun { stdout: string; stderr: string; code: number | null; signal: string | null; status: "TO" | "OL" | null }

function runNode(file: string, stdin: string, timeoutMs: number): Promise<LocalRun> {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [file], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let stdout = "", stderr = "";
    let status: LocalRun["status"] = null;
    const timer = setTimeout(() => { status = "TO"; child.kill("SIGKILL"); }, timeoutMs);
    child.stdout.on("data", d => {
      stdout += d;
      if (stdout.length > MAX_OUTPUT) { status = "OL"; child.kill("SIGKILL"); }
    });
    child.stderr.on("data", d => { stderr += d; });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ stdout: status ? "" : stdout, stderr, code, signal, status });
    });
    child.stdin.on("error", () => { /* child exited early */ });
    child.stdin.end(stdin);
  });
}

/**
 * Replace fetch("/api/run") with a local run of the submitted file, in the
 * shape Piston's /api/v2/execute returns. Returns a function that restores fetch.
 * `mode: "down"` makes the runner unreachable instead.
 */
export function installLocalNodeExecutor(mode: "node" | "down" = "node"): { restore: () => void; runs: number } {
  const realFetch = globalThis.fetch;
  const state = { runs: 0, restore: () => { globalThis.fetch = realFetch; } };
  globalThis.fetch = (async (url: unknown, init?: { body?: unknown }) => {
    if (String(url) !== "/api/run") return realFetch(url as string, init as RequestInit);
    if (mode === "down") throw new TypeError("fetch failed");
    state.runs++;
    const body = JSON.parse(String(init?.body));
    const dir = mkdtempSync(join(tmpdir(), "provecode-run-"));
    try {
      const file = join(dir, body.files[0].name);
      writeFileSync(file, body.files[0].content);
      const run = await runNode(file, body.stdin, body.run_timeout ?? 3000);
      return new Response(JSON.stringify({ language: body.language, version: "local", run }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }) as unknown as typeof fetch;
  return state;
}

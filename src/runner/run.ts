// ============================================================================
// Run the learner's code against testcases on the Piston backend (proxied at
// /api/run; start it with `npm run backend`), or in the browser in hosted
// builds (browserRunner.ts).
// ============================================================================

import type { SupportedLanguage, TestCase } from "../contracts";
import type { ProblemMeta } from "../leetcode/api";
import { runInBrowser } from "./browserRunner";
import { HarnessProgram, RESULT_MARKER, USES_BROWSER_RUNNER, buildProgram, unsupportedReason } from "./harness";
import { compileTypeScript } from "./typescript";

export type RunVerdict =
  | "Accepted"
  | "Finished" // ran, but no expected outputs to check against
  | "Wrong Answer"
  | "Runtime Error"
  | "Compile Error"
  | "Time Limit Exceeded"
  | "Output Limit Exceeded"
  | "Not Supported"
  | "Runner Unavailable";

export interface CaseResult {
  input: string;
  expected: string;
  output: string | null;
  stdout: string;
  error: string | null;
  /** null when the output can't be checked */
  passed: boolean | null;
  /** It differs from the example, but this problem accepts several answers */
  uncertain: boolean;
}

export interface RunResult {
  verdict: RunVerdict;
  cases: CaseResult[];
  /** Compile error, crash output, or why the run couldn't happen */
  message: string | null;
  runtimeMs: number | null;
}

const RUN_TIMEOUT_MS = 3000;

export async function runTests(
  language: SupportedLanguage,
  code: string,
  meta: ProblemMeta | null,
  caseArgs: string[][],
  testCases: TestCase[],
  options: { allowedLanguages?: readonly string[] } = {}
): Promise<RunResult> {
  const blank = (verdict: RunVerdict, message: string): RunResult => ({ verdict, cases: [], message, runtimeMs: null });

  const reason = unsupportedReason(language, meta, options.allowedLanguages);
  if (reason) return blank("Not Supported", reason);
  if (caseArgs.length === 0) return blank("Not Supported", "This problem has no example testcases to run.");

  let source = code;
  if (language === "typescript") {
    const compiled = await compileTypeScript(code);
    if (!compiled.ok) return blank("Compile Error", compiled.errors);
    source = compiled.js;
  }
  const program = buildProgram(language, source);
  const stdin = JSON.stringify({ meta, cases: caseArgs });
  if (USES_BROWSER_RUNNER) {
    try {
      return judge(await runInBrowser(program.source, stdin, RUN_TIMEOUT_MS), program, meta, testCases);
    } catch (err) {
      return blank("Runner Unavailable", (err as Error).message);
    }
  }

  let response: Response;
  try {
    response = await fetch("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        language: program.language,
        version: "*",
        files: [{ name: program.fileName, content: program.source }],
        stdin,
        run_timeout: RUN_TIMEOUT_MS,
        compile_timeout: 10000
      })
    });
  } catch {
    return blank("Runner Unavailable", "Couldn't reach the code runner. Start it with: npm run backend");
  }
  if (response.status === 502 || response.status === 503 || response.status === 504) {
    return blank("Runner Unavailable", "The code runner isn't running. Start it with: npm run backend");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    return blank("Runner Unavailable", body?.message ?? `The code runner returned HTTP ${response.status}.`);
  }

  if (body.compile && body.compile.code !== 0) {
    return blank("Compile Error", cleanup(body.compile.stderr || body.compile.stdout || body.compile.output, program));
  }
  return judge(body.run ?? {}, program, meta, testCases);
}

/** Turn a finished run, from Piston or the browser, into a verdict. */
function judge(
  run: { stdout?: string; stderr?: string; status?: string | null; message?: string },
  program: HarnessProgram, meta: ProblemMeta | null, testCases: TestCase[]
): RunResult {
  const blank = (verdict: RunVerdict, message: string): RunResult => ({ verdict, cases: [], message, runtimeMs: null });
  const stdout: string = run.stdout ?? "";
  const markerAt = stdout.lastIndexOf(RESULT_MARKER);

  if (markerAt < 0) {
    // Piston/isolate status: TO = timed out, OL = output limit, else crashed
    if (run.status === "TO") {
      return blank("Time Limit Exceeded", `Your code took longer than ${RUN_TIMEOUT_MS / 1000}s.`);
    }
    if (run.status === "OL") {
      return blank("Output Limit Exceeded", "Your code printed too much output.");
    }
    return blank("Runtime Error", cleanup(run.stderr || stdout || run.message || "The program exited without output.", program));
  }

  const raw: { ok: boolean; output?: string; stdout: string; error?: string; ms: number }[] =
    JSON.parse(stdout.slice(markerAt + RESULT_MARKER.length));
  const cases: CaseResult[] = raw.map((r, i) => {
    const expected = testCases[i]?.expectedOutput ?? "";
    let passed: boolean | null = null;
    let uncertain = false;
    if (!r.ok) {
      passed = false;
    } else if (expected.trim() !== "") {
      const rules = meta?.rules;
      const output = r.output ?? "null";
      passed = [expected, ...(rules?.alternatives[i] ?? [])].some(answer => outputsMatch(output, answer, rules?.order));
      if (!passed && rules?.severalAnswers) {
        passed = null;
        uncertain = true;
      }
    }
    return {
      input: testCases[i]?.input ?? "",
      expected,
      output: r.ok ? r.output ?? "null" : null,
      stdout: r.stdout,
      error: r.ok ? null : cleanup(r.error ?? "", program),
      passed,
      uncertain
    };
  });

  const verdict: RunVerdict = cases.some(c => c.error)
    ? "Runtime Error"
    : cases.some(c => c.passed === false) ? "Wrong Answer"
    : cases.some(c => c.passed) && !cases.some(c => c.uncertain) ? "Accepted" : "Finished";
  return {
    verdict,
    cases,
    message: cases.find(c => c.error)?.error
      ?? (verdict === "Finished" && cases.some(c => c.uncertain)
        ? "This problem accepts more than one answer. Yours differs from the example, so ProveCode can't tell whether it's right." : null),
    runtimeMs: raw.reduce((n, r) => n + r.ms, 0)
  };
}

/**
 * Make error output refer to the learner's code: drop the harness's own
 * stack frames, shorten sandbox paths and shift line numbers back past the
 * hidden prelude.
 */
function cleanup(text: string, program: HarnessProgram): string {
  const shift = (n: string) => String(Math.max(1, Number(n) - program.lineOffset));
  const inUserCode = (n: string) => {
    const line = Number(n) - program.lineOffset;
    return line >= 1 && line <= program.codeLines;
  };
  const out: string[] = [];
  let skipping = false;
  for (const line of text.split("\n")) {
    // Python frames: drop the driver's frame and its source/caret lines
    const py = /^\s*File "[^"]*", line (\d+)(?:, in (\S+))?/.exec(line);
    if (py) {
      skipping = py[2] === "__pc_main" || !inUserCode(py[1]);
      if (!skipping) out.push(line.replace(/File "[^"]*"/, `File "${program.fileName}"`).replace(/line \d+/, `line ${shift(py[1])}`));
      continue;
    }
    if (skipping && /^\s/.test(line)) continue;
    skipping = false;
    // JavaScript frames: drop driver/node internals
    if (/^\s+at /.test(line)) {
      const frame = new RegExp(`${program.fileName.replace(".", "\\.")}:(\\d+)`).exec(line);
      if (!frame || !inUserCode(frame[1])) continue;
    }
    out.push(line
      .replace(/\/piston\/jobs\/[^/]+\/|\/box\/submission\//g, "")
      .replace(new RegExp(`${program.fileName.replace(".", "\\.")}:(\\d+)`, "g"), (_m, n) => `${program.fileName}:${shift(n)}`));
  }
  return out.join("\n").trim();
}

// ----------------------------------------------------------------------------
// Output comparison: JSON-aware, with tolerance for floating point
// ----------------------------------------------------------------------------

export function outputsMatch(actual: string, expected: string, order: "strict" | "rows" | "nested" = "strict"): boolean {
  const a = parseLoose(actual), e = parseLoose(expected);
  if (a.ok && e.ok) {
    if (order === "strict") return deepEqual(a.value, e.value);
    const nested = order === "nested";
    return deepEqual(sorted(a.value, nested), sorted(e.value, nested));
  }
  return actual.replace(/\s+/g, "") === expected.replace(/\s+/g, "");
}

/** Sort an array's items (and with `nested`, each row's items first) so order doesn't matter. */
function sorted(value: unknown, nested: boolean): unknown {
  if (!Array.isArray(value)) return value;
  const items = nested ? value.map(item => sorted(item, true)) : [...value];
  return items.every(item => typeof item === "number")
    ? items.sort((x, y) => (x as number) - (y as number))
    : items.sort((x, y) => {
        const a = JSON.stringify(x), b = JSON.stringify(y);
        return a < b ? -1 : a > b ? 1 : 0;
      });
}

function parseLoose(text: string): { ok: boolean; value?: unknown } {
  try {
    return { ok: true, value: JSON.parse(text.trim()) };
  } catch {
    return { ok: false };
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as object), kb = Object.keys(b as object);
    return ka.length === kb.length && ka.every(k => deepEqual((a as any)[k], (b as any)[k]));
  }
  return a === b;
}

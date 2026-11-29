// ============================================================================
// Real mutation verification on the project's code runner (runner/run.ts:
// Piston, or the browser sandbox in hosted builds). A RunResult is turned
// into an ExecutionReport; nothing here guesses what code would output.
// ============================================================================

import type { CaseResult, RunResult } from "../runner/run";
import type { ExecutionReport, ExecutionStatus, MutationVerifier } from "./types";

const MAX_ACTUAL_CHARS = 300;

/** The first line of an error, e.g. "TypeError: Cannot read properties of undefined (reading 'x')". */
function errorSummary(error: string): string {
  const line = error.split("\n").map(l => l.trim()).find(Boolean) ?? "Runtime error";
  return line.length > MAX_ACTUAL_CHARS ? `${line.slice(0, MAX_ACTUAL_CHARS)}…` : line;
}

function failingCase(c: CaseResult): ExecutionReport["failingTestCase"] {
  return {
    input: c.input,
    expectedOutput: c.expected,
    actualOutput: c.error != null ? errorSummary(c.error) : (c.output ?? "null")
  };
}

/** Classify a finished run. Pure: the same RunResult always gives the same report. */
export function classifyRunResult(result: RunResult): ExecutionReport {
  const totalCount = result.cases.length;
  const passedCount = result.cases.filter(c => c.passed === true).length;
  const report = (status: ExecutionStatus, failing: CaseResult | null = null): ExecutionReport => ({
    status,
    failingTestCase: failing ? failingCase(failing) : null,
    passedCount,
    totalCount,
    message: result.message
  });

  switch (result.verdict) {
    case "Accepted":
      return report("PASSED");
    case "Wrong Answer":
    case "Runtime Error": {
      // Prefer a plain wrong answer as evidence: it's the clearest to show
      const wrong = result.cases.find(c => c.passed === false && c.error == null);
      if (wrong) return report("WRONG_ANSWER", wrong);
      const crashed = result.cases.find(c => c.passed === false && c.error != null);
      return report("RUNTIME_ERROR", crashed ?? null); // null: the whole program crashed
    }
    case "Time Limit Exceeded":
      return report("TIMEOUT");
    case "Output Limit Exceeded":
      return report("OUTPUT_LIMIT");
    case "Compile Error":
      return report("COMPILE_ERROR");
    case "Finished":
    case "Not Supported":
      return report("UNVERIFIABLE");
    case "Runner Unavailable":
      return report("INFRASTRUCTURE_ERROR");
    default:
      return report("INFRASTRUCTURE_ERROR");
  }
}

/**
 * A verifier that really runs code with the project's runner. `run` should
 * call runTests() with the problem's metadata and test cases.
 */
export function createRunTestsVerifier(run: (code: string) => Promise<RunResult>): MutationVerifier {
  return async code => {
    try {
      return classifyRunResult(await run(code));
    } catch (err) {
      return {
        status: "INFRASTRUCTURE_ERROR",
        failingTestCase: null,
        passedCount: 0,
        totalCount: 0,
        message: `The code runner failed: ${(err as Error)?.message ?? err}`
      };
    }
  };
}

// ============================================================================
// The Bug-Injection Engine: parse accepted code with Tree-sitter, propose
// single-line AST mutations, and only hand out one that really fails a
// supplied test case when run. Anything less is a fallback (Boss Round).
// ============================================================================

import type { GenerateBugResponse, SupportedLanguage, TestCase } from "../contracts";
import { applyCandidate, checkMutatedSyntax } from "./apply";
import { parseSource } from "./parser";
import { RULES, findCandidates, orderCandidates } from "./rules";
import type {
  AppliedMutation, AttemptOutcome, BugGenerationReport, BugInjectionOptions, CandidateAttempt, ExecutionReport,
  FallbackReason, MutationCandidate, MutationRule, MutationVerifier
} from "./types";

const DEFAULT_MAX_ATTEMPTS = 6;
const MAX_ATTEMPTS_LIMIT = 20;
const DEFAULT_EXECUTION_TIMEOUT_MS = 20_000;
/** Candidates examined in total, including ones rejected before running */
const MAX_CANDIDATES_EXAMINED = 60;

export interface BugGenerationResult {
  response: GenerateBugResponse;
  report: BugGenerationReport;
}

export class BugInjectionEngine {
  private readonly language: SupportedLanguage;
  private readonly testCases: TestCase[];
  private readonly verifier?: MutationVerifier;
  private readonly maxAttempts: number;
  private readonly executionTimeoutMs: number;
  private readonly rules: readonly MutationRule[];

  /**
   * @param verifier really runs code against `testCases`. Without one the
   *   engine never certifies a bug and always asks for the fallback.
   */
  constructor(language: SupportedLanguage, testCases: TestCase[], verifier?: MutationVerifier, options: BugInjectionOptions = {}) {
    this.language = language;
    this.testCases = testCases;
    this.verifier = verifier;
    const attempts = Math.floor(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
    this.maxAttempts = Math.min(MAX_ATTEMPTS_LIMIT, Math.max(1, Number.isFinite(attempts) ? attempts : DEFAULT_MAX_ATTEMPTS));
    this.executionTimeoutMs = Math.max(1, options.executionTimeoutMs ?? DEFAULT_EXECUTION_TIMEOUT_MS);
    this.rules = options.rules ?? RULES;
  }

  /** The shared-contract payload. Never throws. */
  public async generateBug(acceptedCode: string, sessionId?: string, problemId?: string): Promise<GenerateBugResponse> {
    return (await this.generateBugWithReport(acceptedCode, sessionId, problemId)).response;
  }

  /** The payload plus the evidence behind it (baseline run, every attempt). Never throws. */
  public async generateBugWithReport(acceptedCode: string, _sessionId?: string, _problemId?: string): Promise<BugGenerationResult> {
    const report: BugGenerationReport = {
      language: this.language,
      baseline: null,
      candidatesFound: 0,
      attempts: [],
      fallbackReason: null,
      message: null
    };
    try {
      return await this.run(acceptedCode, report);
    } catch (err) {
      return fallback(report, false, "INFRASTRUCTURE_ERROR", `Unexpected engine error: ${(err as Error)?.message ?? err}`);
    }
  }

  private async run(acceptedCode: string, report: BugGenerationReport): Promise<BugGenerationResult> {
    const verifier = this.verifier;
    if (!verifier) return fallback(report, false, "NO_VERIFIER", "No code runner is available to prove a bug breaks a test.");
    if (this.testCases.length === 0) return fallback(report, false, "NO_TEST_CASES", "There are no test cases to break.");

    // 1. Parse and find candidates (cheap, before running anything)
    const parsed = await parseSource(this.language, acceptedCode);
    if (!parsed.ok) return fallback(report, false, parsed.reason, parsed.message);
    let candidates: MutationCandidate[];
    try {
      candidates = orderCandidates(findCandidates(parsed.source, this.rules));
    } finally {
      parsed.source.dispose();
    }
    report.candidatesFound = candidates.length;
    if (candidates.length === 0) return fallback(report, true, "NO_ELIGIBLE_NODES", "No expression in this code suits a mutation.");

    // 2. The accepted code itself must pass every test
    const baseline = await this.execute(verifier, acceptedCode);
    report.baseline = baseline;
    if (baseline.status === "INFRASTRUCTURE_ERROR") {
      return fallback(report, false, "INFRASTRUCTURE_ERROR", baseline.message ?? "The code runner is unavailable.");
    }
    if (baseline.status !== "PASSED") {
      return fallback(report, false, "BASELINE_FAILED",
        `The accepted code didn't pass its own tests (${baseline.status}), so a failing mutant would prove nothing.`);
    }

    // 3. Try candidates one at a time; the first that really fails a test wins
    let executed = 0;
    for (const candidate of candidates.slice(0, MAX_CANDIDATES_EXAMINED)) {
      if (executed >= this.maxAttempts) break;
      const mutation = applyCandidate(acceptedCode, candidate);
      if (!mutation) continue;

      const syntax = await checkMutatedSyntax(this.language, mutation);
      if (!syntax.ok) {
        report.attempts.push(attempt(mutation, "REJECTED_SYNTAX", null, syntax.reason));
        continue;
      }

      const execution = await this.execute(verifier, mutation.mutatedCode);
      executed++;
      const outcome = this.judge(execution);
      report.attempts.push(attempt(mutation, outcome.outcome, execution, outcome.reason));
      if (outcome.outcome === "ABORTED_INFRASTRUCTURE") {
        return fallback(report, false, "INFRASTRUCTURE_ERROR", execution.message ?? "The code runner became unavailable.");
      }
      if (outcome.outcome === "ACCEPTED" && execution.failingTestCase) {
        return {
          report,
          response: {
            success: true,
            fallbackRequired: false,
            mutation: {
              mutatedCode: mutation.mutatedCode,
              brokenLine: mutation.brokenLine,
              originalLineText: mutation.originalLineText,
              mutatedLineText: mutation.mutatedLineText,
              ruleApplied: candidate.ruleApplied,
              failingTestCase: { ...execution.failingTestCase }
            }
          }
        };
      }
    }
    return fallback(report, true, "NO_VERIFIED_MUTATION",
      `None of the ${report.attempts.length} mutation(s) tried failed a test.`);
  }

  /** Decide what a mutant's run proves. */
  private judge(execution: ExecutionReport): { outcome: AttemptOutcome; reason: string } {
    switch (execution.status) {
      case "PASSED":
        return { outcome: "REJECTED_SURVIVED", reason: "The mutant still passes every test." };
      case "WRONG_ANSWER":
      case "RUNTIME_ERROR": {
        const failing = execution.failingTestCase;
        if (!failing) return { outcome: "REJECTED_NO_EVIDENCE", reason: "It failed, but no single test case can be blamed." };
        const known = this.testCases.some(tc => tc.input === failing.input && tc.expectedOutput === failing.expectedOutput);
        if (!known) return { outcome: "REJECTED_NO_EVIDENCE", reason: "The failing case isn't one of the supplied test cases." };
        return {
          outcome: "ACCEPTED",
          reason: execution.status === "WRONG_ANSWER"
            ? `Wrong answer: expected ${failing.expectedOutput}, got ${failing.actualOutput}.`
            : `Runtime error on a test case: ${failing.actualOutput}.`
        };
      }
      case "COMPILE_ERROR":
        return { outcome: "REJECTED_COMPILE", reason: execution.message ?? "The mutant doesn't compile." };
      case "TIMEOUT":
        return { outcome: "REJECTED_TIMEOUT", reason: "The mutant timed out, so no test case can be shown failing." };
      case "OUTPUT_LIMIT":
      case "UNVERIFIABLE":
        return { outcome: "REJECTED_NO_EVIDENCE", reason: `The mutant's outputs couldn't be checked (${execution.status}).` };
      case "INFRASTRUCTURE_ERROR":
      default:
        return { outcome: "ABORTED_INFRASTRUCTURE", reason: execution.message ?? "The code runner is unavailable." };
    }
  }

  /** Run code with the verifier, turning a throw or a hang into an infrastructure error. */
  private async execute(verifier: MutationVerifier, code: string): Promise<ExecutionReport> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const infra = (message: string): ExecutionReport => ({
      status: "INFRASTRUCTURE_ERROR", failingTestCase: null, passedCount: 0, totalCount: 0, message
    });
    const guard = new Promise<ExecutionReport>(resolve => {
      timer = setTimeout(() => resolve(infra(`The code runner didn't answer within ${this.executionTimeoutMs} ms.`)),
        this.executionTimeoutMs);
    });
    try {
      const result = await Promise.race([
        verifier(code).catch(err => infra(`The code runner failed: ${(err as Error)?.message ?? err}`)),
        guard
      ]);
      return isReport(result) ? result : infra("The code runner returned an invalid result.");
    } finally {
      clearTimeout(timer);
    }
  }
}

function isReport(value: unknown): value is ExecutionReport {
  return !!value && typeof value === "object" && typeof (value as ExecutionReport).status === "string";
}

function attempt(mutation: AppliedMutation, outcome: AttemptOutcome, execution: ExecutionReport | null, reason: string): CandidateAttempt {
  return {
    ruleApplied: mutation.candidate.ruleApplied,
    ruleId: mutation.candidate.ruleId,
    brokenLine: mutation.brokenLine,
    column: mutation.column,
    originalLineText: mutation.originalLineText,
    mutatedLineText: mutation.mutatedLineText,
    originalExpression: mutation.originalExpression,
    mutatedExpression: mutation.mutatedExpression,
    outcome,
    execution,
    reason
  };
}

/**
 * success: true means the search ran and simply found no verified bug;
 * success: false means it couldn't run properly. Both need the fallback.
 */
function fallback(report: BugGenerationReport, success: boolean, reason: FallbackReason, message: string): BugGenerationResult {
  report.fallbackReason = reason;
  report.message = message;
  return { report, response: { success, fallbackRequired: true } };
}

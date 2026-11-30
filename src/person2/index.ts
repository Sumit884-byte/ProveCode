// ============================================================================
// Person 2: Plain-Code Bug-Injection Engine
// Deterministic, non-AI mutations on a Tree-sitter syntax tree, each one
// proven by really running it against the problem's test cases.
//
//   parser.ts        Tree-sitter (web-tree-sitter WASM): code -> syntax tree
//   rules.ts         mutation rules (OFF_BY_ONE ... BOUNDARY_NEGATION)
//   apply.ts         apply one edit; single-line and re-parse checks
//   verification.ts  RunResult (runner/run.ts) -> ExecutionReport
//   engine.ts        baseline run, bounded candidate retries, fallback
// ============================================================================

export { BugInjectionEngine } from "./engine";
export type { BugGenerationResult } from "./engine";
export { createRunTestsVerifier, classifyRunResult } from "./verification";
export { AST_LANGUAGES, configureGrammarAssets, parseSource } from "./parser";
export type { GrammarAssets } from "./parser";
export { RULES, V1_RULES, V2_RULES, findCandidates, orderCandidates } from "./rules";
export type {
  AttemptOutcome, BugGenerationReport, BugInjectionOptions, CandidateAttempt, ExecutionReport, ExecutionStatus,
  FailingTestCase, FallbackReason, MutationCandidate, MutationRule, MutationVerifier
} from "./types";

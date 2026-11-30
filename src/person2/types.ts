// ============================================================================
// Person 2: types shared by the parser, the mutation rules, verification and
// the engine. The public payload is GenerateBugResponse in ../contracts.ts;
// nothing here changes it.
// ============================================================================

import type { BugRuleType, SupportedLanguage } from "../contracts";

// ----------------------------------------------------------------------------
// Syntax tree
// ----------------------------------------------------------------------------

/** 0-based row/column, as Tree-sitter reports them. */
export interface SyntaxPoint {
  row: number;
  column: number;
}

/**
 * The part of a Tree-sitter node the rules use. web-tree-sitter's Node
 * satisfies it structurally, so rules don't depend on the WASM binding.
 * startIndex/endIndex are whatever unit the binding uses (UTF-8 bytes in
 * web-tree-sitter 0.25); ParsedSource converts them to string indexes.
 */
export interface SyntaxNode {
  readonly type: string;
  readonly text: string;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly startPosition: SyntaxPoint;
  readonly endPosition: SyntaxPoint;
  readonly children: (SyntaxNode | null)[];
  readonly namedChildren: (SyntaxNode | null)[];
  readonly parent: SyntaxNode | null;
  readonly hasError: boolean;
  readonly isMissing: boolean;
  childForFieldName(fieldName: string): SyntaxNode | null;
}

/** Grammar used for a source language. */
export type GrammarId = "javascript" | "typescript";

export interface ParsedSource {
  language: SupportedLanguage;
  grammar: GrammarId;
  code: string;
  root: SyntaxNode;
  /** String index (UTF-16) where a node starts/ends in `code`. */
  start(node: SyntaxNode): number;
  end(node: SyntaxNode): number;
  /** Release the WASM tree. */
  dispose(): void;
}

export type ParseResult =
  | { ok: true; source: ParsedSource }
  | { ok: false; reason: "UNSUPPORTED_LANGUAGE" | "PARSER_UNAVAILABLE" | "SYNTAX_ERROR"; message: string };

// ----------------------------------------------------------------------------
// Mutations
// ----------------------------------------------------------------------------

/**
 * One targeted edit: replace code[start, end) with `replacement`.
 * `anchor` is the expression or statement whose meaning changes; after the
 * edit the re-parsed code must contain a node of `expectedType` spanning the
 * anchor's new extent, which guarantees the edit didn't re-associate
 * neighbouring operators.
 */
export interface MutationCandidate {
  ruleApplied: BugRuleType;
  /** Finer-grained rule, e.g. "relational-boundary" */
  ruleId: string;
  start: number;
  end: number;
  replacement: string;
  anchorStart: number;
  anchorEnd: number;
  expectedType: string;
  description: string;
  /** 1 = v1 rule (tried first), 2 = v2 rule. Set by findCandidates from the rule. */
  tier?: 1 | 2;
}

export interface AppliedMutation {
  candidate: MutationCandidate;
  mutatedCode: string;
  /** 1-indexed */
  brokenLine: number;
  /** 1-indexed column (in string characters) where the edit starts */
  column: number;
  originalLineText: string;
  mutatedLineText: string;
  /** The expression whose meaning changed, before and after */
  originalExpression: string;
  mutatedExpression: string;
}

export interface MutationRule {
  ruleApplied: BugRuleType;
  ruleId: string;
  /** Grammars the rule understands */
  grammars: readonly GrammarId[];
  /** 1 (default): tried first. 2: tried after every tier 1 candidate. */
  tier?: 1 | 2;
  /** Candidates for one node, or none. Must not edit across lines. */
  match(node: SyntaxNode, source: ParsedSource): MutationCandidate[];
}

// ----------------------------------------------------------------------------
// Execution and verification
// ----------------------------------------------------------------------------

export type ExecutionStatus =
  | "PASSED"               // every test checked and passed
  | "WRONG_ANSWER"         // ran, at least one output differs
  | "RUNTIME_ERROR"        // threw / crashed
  | "TIMEOUT"              // time limit exceeded
  | "OUTPUT_LIMIT"         // printed too much
  | "COMPILE_ERROR"        // syntax or type errors
  | "UNVERIFIABLE"         // ran, but outputs couldn't be checked (no expected output, several answers, unsupported)
  | "INFRASTRUCTURE_ERROR"; // the runner couldn't run it at all

export interface FailingTestCase {
  input: string;
  expectedOutput: string;
  actualOutput: string;
}

/** What really happened when code ran against the test cases. */
export interface ExecutionReport {
  status: ExecutionStatus;
  /** The first test that failed, when it can be attributed to one */
  failingTestCase: FailingTestCase | null;
  passedCount: number;
  totalCount: number;
  /** Runner message (compile error text, crash output, why it couldn't run) */
  message: string | null;
}

/**
 * Really runs code against the problem's test cases. There is no default:
 * without a verifier the engine refuses to certify a bug.
 */
export type MutationVerifier = (code: string) => Promise<ExecutionReport>;

// ----------------------------------------------------------------------------
// Engine options and diagnostics
// ----------------------------------------------------------------------------

export interface BugInjectionOptions {
  /** Most candidates to execute before falling back (default 6, max 20) */
  maxAttempts?: number;
  /** Per-execution guard on top of the runner's own limits (default 20000 ms) */
  executionTimeoutMs?: number;
  /** Rule registry to use (default RULES from rules.ts) */
  rules?: readonly MutationRule[];
}

export type AttemptOutcome =
  | "ACCEPTED"
  | "REJECTED_SYNTAX"       // mutated code doesn't parse, or the edit changed the tree's shape
  | "REJECTED_COMPILE"      // runner reported a compile error
  | "REJECTED_SURVIVED"     // still passes every test
  | "REJECTED_TIMEOUT"      // timed out: no test can be blamed
  | "REJECTED_NO_EVIDENCE"  // failed, but not attributably to a supplied test case
  | "ABORTED_INFRASTRUCTURE";

export interface CandidateAttempt {
  ruleApplied: BugRuleType;
  ruleId: string;
  brokenLine: number;
  column: number;
  originalLineText: string;
  mutatedLineText: string;
  originalExpression: string;
  mutatedExpression: string;
  outcome: AttemptOutcome;
  /** Present when the candidate was executed */
  execution: ExecutionReport | null;
  reason: string;
}

export type FallbackReason =
  | "NO_VERIFIER"
  | "NO_TEST_CASES"
  | "UNSUPPORTED_LANGUAGE"
  | "PARSER_UNAVAILABLE"
  | "SYNTAX_ERROR"
  | "BASELINE_FAILED"
  | "INFRASTRUCTURE_ERROR"
  | "NO_ELIGIBLE_NODES"
  | "NO_VERIFIED_MUTATION";

/** Why the engine answered as it did; not part of the shared contract. */
export interface BugGenerationReport {
  language: SupportedLanguage;
  baseline: ExecutionReport | null;
  candidatesFound: number;
  attempts: CandidateAttempt[];
  fallbackReason: FallbackReason | null;
  message: string | null;
}

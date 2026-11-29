// ============================================================================
// 1. SHARED ENUMS & PRIMITIVES
// ============================================================================

export type SupportedLanguage = "python" | "javascript" | "typescript" | "cpp" | "java";

export type BugRuleType =
  | "OFF_BY_ONE"        // e.g., < to <=, len - 1 to len
  | "OPERATOR_FLIP"     // e.g., && to ||, + to -
  | "RETURN_TAMPER"     // e.g., return true to return false
  | "LOOP_INIT_SHIFT"   // e.g., i = 0 to i = 1
  | "BOUNDARY_NEGATION"; // e.g., if (x) to if (!x)

export type ChallengeVerdict = "PROVEN" | "NOT_YET";

export type InferenceRuntime = "ON_DEVICE_NANO" | "CLOUD_GEMINI"
  | "LOCAL_CHECKS"; // no AI: running code and fixed rules, in this browser and the code runner

// ============================================================================
// 2. PERSON 1 -> PERSON 2 (Request to Plant a Bug)
// ============================================================================

export interface TestCase {
  id: string;
  input: string;
  expectedOutput: string;
}

export interface GenerateBugRequest {
  sessionId: string;
  problemId: string;
  language: SupportedLanguage;
  acceptedCode: string;
  testCases: TestCase[]; // Needed by Person 2 to verify the planted bug actually fails
}

// ============================================================================
// 3. PERSON 2 -> PERSON 1 & PERSON 3 (Planted Bug Payload)
// ============================================================================

export interface GenerateBugResponse {
  success: boolean;
  /** Fallback flag if AST parser couldn't find a valid failing mutation */
  fallbackRequired: boolean;
  mutation?: {
    mutatedCode: string;
    brokenLine: number; // 1-indexed line number for Monaco Editor
    originalLineText: string;
    mutatedLineText: string;
    ruleApplied: BugRuleType;
    /** Which test case broke so Person 1 can optionally show the failing input */
    failingTestCase: {
      input: string;
      expectedOutput: string;
      actualOutput: string;
    };
  };
}

// ============================================================================
// 4. PERSON 1 -> PERSON 3 (Grading the 90-Second Bug Hunt)
// ============================================================================

export interface GradeBugHuntRequest {
  sessionId: string;
  problemId: string;
  language: SupportedLanguage;
  originalLineText: string;
  mutatedLineText: string;
  actualBrokenLine: number;
  userSelectedLine: number;
  userExplanation: string;
  timeRemainingSec: number; // 0 if timed out
  /** Whether the code passes the tests with the learner's fix; null if it wasn't run */
  fixPassesTests: boolean | null;
  /** The learner's replacement for the line they picked */
  userFix: string;
}

export interface GradeBugHuntResponse {
  verdict: ChallengeVerdict;
  lineMatched: boolean;
  /** 1-2 sentence explanation of why their reasoning passed or failed */
  feedback: string;
  /** Proves hybrid execution in UI/logs */
  executedOn: InferenceRuntime;
  latencyMs: number;
  /** Null if no model reviewed it (AI off or unavailable, or the fix was wrong) */
  review: ExplanationReview | null;
}

/** An AI model's opinion of a Bug Hunt explanation */
export interface ExplanationReview {
  rating: "correct" | "partly" | "incorrect";
  feedback: string;
  reviewedOn: "ON_DEVICE_NANO" | "CLOUD_GEMINI";
}

// ============================================================================
// 5. PERSON 1 <-> PERSON 3 (Adaptive Hints & Cloud Boss Round)
// ============================================================================

export interface AdaptiveHintRequest {
  problemId: string;
  problemDescription: string;
  language: SupportedLanguage;
  currentCode: string;
  hintLevel: number; // 1 = first hint, then more specific
  title?: string;
  previousHints?: string[]; // already shown for this situation
  starterCode?: string;
  topics?: string[];
  problemHints?: string[]; // HTML, from the problem itself
  /** The last run, only if the code hasn't changed since */
  lastRun?: { verdict: string; message: string | null; input?: string; expected?: string; output?: string };
  bugHunt?: { rule: BugRuleType; input: string; expected: string; actual: string };
  /** True during a Boss Round */
  predicting?: boolean;
}

export interface AdaptiveHintResponse {
  hintText: string;
  executedOn: InferenceRuntime;
  latencyMs: number;
}

export interface BossRoundRequest {
  sessionId: string;
  problemId: string;
  problemDescription: string;
  language: SupportedLanguage;
  acceptedCode: string;
  /** An input, and what the learner's code really returns for it */
  prediction: { input: string; output: string };
}

export interface BossRoundChallenge {
  challengeId: string;
  question: string; // e.g., Edge-case input trap or complexity trade-off on their exact variables
  input: string;
  expectedConcept: string; // The right answer, passed back during grading
  executedOn: InferenceRuntime;
}

export interface GradeBossRoundRequest {
  challengeId: string;
  question: string;
  expectedConcept: string;
  acceptedCode: string;
  userAnswer: string;
}

export interface GradeBossRoundResponse {
  verdict: ChallengeVerdict;
  feedback: string;
  executedOn: InferenceRuntime;
  latencyMs: number;
}

// ============================================================================
// 6. FIRESTORE DATABASE SCHEMA (Person 1 Writes, Dashboard Reads)
// Collection: `solve_sessions/{sessionId}`
// ============================================================================

export interface SolveSessionDocument {
  sessionId: string;
  userId: string;
  problemId: string;
  problemTitle: string;
  difficulty: "Easy" | "Medium" | "Hard";
  language: SupportedLanguage;
  createdAt: number; // Unix timestamp (ms)

  // Passive Telemetry (Tracked silently by Person 1)
  telemetry: {
    timeToFirstRunSec: number;
    timeToAcceptSec: number;
    failedSubmissionsCount: number;
    hintCountUsed: number;        // 0 = no hints
    viewedSolution: boolean;      // True if user opened the editorial/solution tab
    pasteEventCount: number;      // Increments on large clipboard paste (>30 chars)
    maxPastedChars: number;
  };

  // 90-Second Bug Hunt Result
  bugHunt: {
    triggered: boolean;
    ruleApplied?: BugRuleType;
    selectedLine?: number;
    actualBrokenLine?: number;
    userExplanation?: string;
    timeTakenSec?: number;
    verdict: ChallengeVerdict;
    gradedBy?: InferenceRuntime;
  };

  // Cloud Boss Round Result (Optional / Hard problems / Streaks)
  bossRound?: {
    triggered: boolean;
    verdict: ChallengeVerdict;
  };
}
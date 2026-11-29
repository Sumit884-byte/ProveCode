// ============================================================================
// Mocks for Day 1 - UI work and AI prompt tuning
// These return hardcoded objects matching the contract types so work
// never waits on Person 2's AST parser.
// ============================================================================

import {
  GenerateBugResponse,
  GradeBugHuntResponse,
  AdaptiveHintResponse,
  BossRoundChallenge,
  GradeBossRoundResponse,
  SolveSessionDocument
} from "../contracts";

// Mock GenerateBugResponse - used by Person 1 UI and Person 3 grading
export const mockGenerateBugResponse: GenerateBugResponse = {
  success: true,
  fallbackRequired: false,
  mutation: {
    mutatedCode: `function findMax(arr: number[]): number {
  let max = arr[0];
  for (let i = 1; i <= arr.length; i++) {  // BUG: should be i < arr.length
    if (arr[i] > max) {
      max = arr[i];
    }
  }
  return max;
}`,
    brokenLine: 4, // 1-indexed: "for (let i = 1; i <= arr.length; i++)"
    originalLineText: `  for (let i = 1; i <= arr.length; i++) {`,
    mutatedLineText: `  for (let i = 1; i <= arr.length; i++) {`,
    ruleApplied: "OFF_BY_ONE",
    failingTestCase: {
      input: "[1, 5, 3, 9, 2]",
      expectedOutput: "9",
      actualOutput: "2" // Bug causes index out of bounds, returns arr[0]=1 or similar
    }
  }
};

// Mock GradeBugHuntResponse - used by Person 1 UI grading
export const mockGradeBugHuntResponse: GradeBugHuntResponse = {
  verdict: "PROVEN",
  lineMatched: true,
  feedback: "Correct! The loop condition `i <= arr.length` causes an off-by-one error at index arr.length, which is undefined. The loop should use `i < arr.length`.",
  executedOn: "ON_DEVICE_NANO",
  latencyMs: 85,
  review: null
};

// Mock AdaptiveHintResponse
export const mockAdaptiveHintResponse: AdaptiveHintResponse = {
  hintText: "Hint: Remember that array indices go from 0 to length-1. Your loop condition might be exceeding the array bounds.",
  executedOn: "ON_DEVICE_NANO",
  latencyMs: 65
};

// Mock BossRoundChallenge
export const mockBossRoundChallenge: BossRoundChallenge = {
  challengeId: "boss-001",
  input: "[]",
  question: "What happens if you pass an empty array [] to your findMax function? How should it behave?",
  expectedConcept: "Edge case handling - should return a default value or throw an appropriate error",
  executedOn: "CLOUD_GEMINI"
};

// Mock GradeBossRoundResponse
export const mockGradeBossRoundResponse: GradeBossRoundResponse = {
  verdict: "PROVEN",
  feedback: "Correct! Handling edge cases like empty arrays is crucial for robust code.",
  executedOn: "CLOUD_GEMINI",
  latencyMs: 1500
};

// Mock SolveSessionDocument for Firestore
export const mockSolveSessionDocument: SolveSessionDocument = {
  sessionId: "session-001",
  userId: "user-123",
  problemId: "prob-001",
  problemTitle: "Find Maximum in Array",
  difficulty: "Medium",
  language: "typescript",
  createdAt: Date.now(),

  telemetry: {
    timeToFirstRunSec: 2.3,
    timeToAcceptSec: 15.7,
    failedSubmissionsCount: 2,
    hintCountUsed: 1,
    viewedSolution: false,
    pasteEventCount: 0,
    maxPastedChars: 0
  },

  bugHunt: {
    triggered: true,
    ruleApplied: "OFF_BY_ONE",
    selectedLine: 4,
    actualBrokenLine: 4,
    userExplanation: "The loop goes one past the last valid index, causing undefined access.",
    timeTakenSec: 58,
    verdict: "PROVEN",
    gradedBy: "ON_DEVICE_NANO"
  },

  bossRound: {
    triggered: false,
    verdict: "NOT_YET" as const
  }
};
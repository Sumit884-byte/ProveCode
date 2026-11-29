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

// Mock problem list for LeetCode fallback
export const mockProblemList: { total: number; problems: Array<{ frontendId: string; title: string; slug: string; difficulty: string; paidOnly: boolean; acRate: number; tags: string[] }> } = {
  total: 100,
  problems: [
    { frontendId: "1", title: "Two Sum", slug: "two-sum", difficulty: "Easy", paidOnly: false, acRate: 55.2, tags: ["Array", "Hash Table"] },
    { frontendId: "2", title: "Add Two Numbers", slug: "add-two-numbers", difficulty: "Medium", paidOnly: false, acRate: 42.1, tags: ["Linked List"] },
    { frontendId: "3", title: "Longest Substring Without Repeating Characters", slug: "longest-substring-without-repeating-characters", difficulty: "Medium", paidOnly: false, acRate: 31.5, tags: ["String", "Sliding Window"] },
    { frontendId: "4", title: "Median of Two Sorted Arrays", slug: "median-of-two-sorted-arrays", difficulty: "Hard", paidOnly: true, acRate: 38.7, tags: ["Array", "Binary Search"] },
    { frontendId: "5", title: "Longest Palindromic Substring", slug: "longest-palindromic-substring", difficulty: "Medium", paidOnly: false, acRate: 44.7, tags: ["String", "Dynamic Programming"] },
    { frontendId: "6", title: "ZigZag Conversion", slug: "zigzag-conversion", difficulty: "Easy", paidOnly: false, acRate: 56.3, tags: ["String"] },
    { frontendId: "7", title: "Reverse Integer", slug: "reverse-integer", difficulty: "Medium", paidOnly: false, acRate: 46.3, tags: ["Math", "Two Pointers"] },
    { frontendId: "8", title: "String to Integer (atoi)", slug: "string-to-integer-atoi", difficulty: "Hard", paidOnly: false, acRate: 30.2, tags: ["Math", "Two Pointers"] },
    { frontendId: "9", title: "Palindrome Number", slug: "palindrome-number", difficulty: "Easy", paidOnly: false, acRate: 59.8, tags: ["Math"] },
    { frontendId: "10", title: "Roman to Integer", slug: "roman-to-integer", difficulty: "Easy", paidOnly: false, acRate: 63.5, tags: ["Math"] }
  ]
};

// Mock random slug that always returns a valid problem
export const mockRandomSlug: string = "two-sum";

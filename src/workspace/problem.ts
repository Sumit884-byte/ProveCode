// ============================================================================
// The problem shown in the workspace: the built-in demo or a LeetCode problem.
// ============================================================================

import type { SupportedLanguage, TestCase } from '../contracts';
import type { ProblemDetail, ProblemMeta } from '../leetcode/api';

export interface ActiveProblem {
  id: string;
  title: string;
  difficulty: "Easy" | "Medium" | "Hard";
  description: string;           // plain text, sent to the AI features
  testCases: TestCase[];
  leetcode: ProblemDetail | null; // null for the built-in demo
  meta: ProblemMeta | null;       // function signature, for running tests
  caseArgs: string[][];           // raw argument values per test case
  listIndex: number;              // position in the Problem List (-1 = demo)
}

/** URL slug of the demo problem (?problem=demo). */
export const DEMO_SLUG = 'demo';

export const DEMO_STARTER_CODE = `function findMax(arr: number[]): number {
  let max = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > max) {
      max = arr[i];
    }
  }
  return max;
}`;

const DEMO_SNIPPETS: Record<SupportedLanguage, string> = {
  typescript: DEMO_STARTER_CODE,
  javascript: "/**\n * @param {number[]} arr\n * @return {number}\n */\nvar findMax = function(arr) {\n    \n};",
  python: "class Solution:\n    def findMax(self, arr: List[int]) -> int:\n        ",
  java: "class Solution {\n    public int findMax(int[] arr) {\n        \n    }\n}",
  cpp: "class Solution {\npublic:\n    int findMax(vector<int>& arr) {\n        \n    }\n};"
};

export const DEMO_PROBLEM: ActiveProblem = {
  id: "prob-001",
  title: "Find Maximum in Array",
  difficulty: "Medium",
  description: "Find Maximum in Array",
  testCases: [
    { id: "tc-1", input: "[1, 5, 3, 9, 2]", expectedOutput: "9" },
    { id: "tc-2", input: "[-3, -1, -7, -2]", expectedOutput: "-1" },
    { id: "tc-3", input: "[42]", expectedOutput: "42" }
  ],
  leetcode: null,
  meta: { name: 'findMax', params: [{ name: 'arr', type: 'integer[]' }], return: { type: 'integer' } },
  caseArgs: [['[1, 5, 3, 9, 2]'], ['[-3, -1, -7, -2]'], ['[42]']],
  listIndex: -1
};

export function fromLeetCode(detail: ProblemDetail, listIndex: number): ActiveProblem {
  return {
    id: `lc-${detail.slug}`,
    title: detail.title,
    difficulty: detail.difficulty,
    description: problemText(detail),
    testCases: detail.testCases,
    leetcode: detail,
    meta: detail.meta,
    caseArgs: detail.caseArgs,
    listIndex: listIndex >= 0 ? listIndex : Math.max(Number(detail.frontendId) - 1, 0)
  };
}

/** Key for a problem's saved data: its slug ('__demo__' can't clash with one). */
export function storageKey(problem: ActiveProblem): string {
  return problem.leetcode ? problem.leetcode.slug : '__demo__';
}

/** Starter code for a language (LeetCode's snippet, or the demo's own). */
export function starterCode(problem: ActiveProblem, language: SupportedLanguage): string {
  if (problem.leetcode) return problem.leetcode.snippets[language] ?? '';
  return DEMO_SNIPPETS[language];
}

/** Names shown beside each argument in testcases and results. */
export function paramNames(problem: ActiveProblem): string[] {
  if (problem.meta?.classname) return ['operations', 'arguments'];
  return (problem.meta?.params ?? []).map(param => param.name);
}

function problemText(detail: ProblemDetail): string {
  if (!detail.contentHtml) return detail.title;
  const doc = new DOMParser().parseFromString(detail.contentHtml, 'text/html');
  return `${detail.title}\n\n${(doc.body.textContent ?? '').trim()}`;
}

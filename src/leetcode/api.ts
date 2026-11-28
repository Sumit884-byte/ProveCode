// ============================================================================
// LeetCode problem source
// Uses LeetCode's (unofficial) GraphQL endpoint via the Vite proxy at
// /api/leetcode (see vite.config.ts). Read-only, no auth: free problems only.
// ============================================================================

import { SupportedLanguage, TestCase } from "../contracts";

const ENDPOINT = "/api/leetcode";

export type Difficulty = "Easy" | "Medium" | "Hard";

export interface ProblemSummary {
  frontendId: string;
  title: string;
  slug: string;
  difficulty: Difficulty;
  paidOnly: boolean;
  acRate: number;
  tags: string[];
}

export interface ProblemDetail extends ProblemSummary {
  contentHtml: string | null; // null for premium problems
  hints: string[];
  testCases: TestCase[];
  snippets: Partial<Record<SupportedLanguage, string>>;
  url: string;
}

export interface ProblemListQuery {
  skip: number;
  limit: number;
  search?: string;
  difficulty?: Difficulty | "";
}

export interface ProblemListPage {
  total: number;
  problems: ProblemSummary[];
}

/** LeetCode's langSlug for each language the platform supports. */
const LANG_SLUG: Record<SupportedLanguage, string> = {
  typescript: "typescript",
  javascript: "javascript",
  python: "python3",
  java: "java",
  cpp: "cpp"
};

async function gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables })
  });
  if (!res.ok) throw new Error(`LeetCode request failed (HTTP ${res.status})`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors[0].message ?? "LeetCode returned an error");
  return json.data as T;
}

const LIST_QUERY = `
query problemList($skip: Int, $limit: Int, $filters: QuestionListFilterInput) {
  questionList(categorySlug: "", limit: $limit, skip: $skip, filters: $filters) {
    totalNum
    data {
      questionFrontendId title titleSlug difficulty isPaidOnly acRate
      topicTags { name }
    }
  }
}`;

const DETAIL_QUERY = `
query problem($titleSlug: String!) {
  question(titleSlug: $titleSlug) {
    questionFrontendId title titleSlug difficulty isPaidOnly acRate
    content exampleTestcases metaData hints
    topicTags { name }
    codeSnippets { langSlug code }
  }
}`;

function toSummary(q: any): ProblemSummary {
  return {
    frontendId: q.questionFrontendId,
    title: q.title,
    slug: q.titleSlug,
    difficulty: q.difficulty,
    paidOnly: q.isPaidOnly,
    acRate: q.acRate,
    tags: (q.topicTags ?? []).map((t: { name: string }) => t.name)
  };
}

export async function fetchProblemList(query: ProblemListQuery): Promise<ProblemListPage> {
  const filters: Record<string, unknown> = {};
  if (query.search?.trim()) filters.searchKeywords = query.search.trim();
  if (query.difficulty) filters.difficulty = query.difficulty.toUpperCase();

  const data = await gql<{ questionList: { totalNum: number; data: any[] } }>(LIST_QUERY, {
    skip: query.skip,
    limit: query.limit,
    filters
  });
  return {
    total: data.questionList.totalNum,
    problems: data.questionList.data.map(toSummary)
  };
}

const detailCache = new Map<string, Promise<ProblemDetail>>();

export function fetchProblem(slug: string): Promise<ProblemDetail> {
  let cached = detailCache.get(slug);
  if (!cached) {
    cached = loadProblem(slug);
    detailCache.set(slug, cached);
    cached.catch(() => detailCache.delete(slug)); // allow retry after failure
  }
  return cached;
}

async function loadProblem(slug: string): Promise<ProblemDetail> {
  const data = await gql<{ question: any | null }>(DETAIL_QUERY, { titleSlug: slug });
  const q = data.question;
  if (!q) throw new Error(`Problem "${slug}" was not found`);

  const snippets: Partial<Record<SupportedLanguage, string>> = {};
  for (const [lang, langSlug] of Object.entries(LANG_SLUG) as [SupportedLanguage, string][]) {
    const snippet = (q.codeSnippets ?? []).find((s: any) => s.langSlug === langSlug);
    if (snippet) snippets[lang] = snippet.code;
  }

  return {
    ...toSummary(q),
    contentHtml: q.content ?? null,
    hints: q.hints ?? [],
    testCases: parseTestCases(q.exampleTestcases ?? "", q.metaData, q.content ?? ""),
    snippets,
    url: `https://leetcode.com/problems/${q.titleSlug}/`
  };
}

/**
 * LeetCode gives example inputs as newline-separated values (one line per
 * parameter) and only states the expected outputs inside the description
 * HTML, so outputs are matched up from the "Output:" lines in the content.
 */
function parseTestCases(exampleTestcases: string, metaDataJson: string | null, contentHtml: string): TestCase[] {
  const lines = exampleTestcases.split("\n").filter(l => l.length > 0);
  if (lines.length === 0) return [];

  let paramNames: string[] = [];
  try {
    const meta = JSON.parse(metaDataJson ?? "{}");
    paramNames = (meta.params ?? []).map((p: { name: string }) => p.name);
  } catch {
    /* fall back to one parameter per case */
  }
  const perCase = Math.max(paramNames.length, 1);
  const outputs = extractOutputs(contentHtml);

  const cases: TestCase[] = [];
  for (let i = 0; i + perCase <= lines.length; i += perCase) {
    const values = lines.slice(i, i + perCase);
    const input = paramNames.length
      ? values.map((v, j) => `${paramNames[j]} = ${v}`).join("\n")
      : values.join("\n");
    cases.push({ id: `tc-${cases.length + 1}`, input, expectedOutput: outputs[cases.length] ?? "" });
  }
  return cases;
}

function extractOutputs(contentHtml: string): string[] {
  const doc = new DOMParser().parseFromString(contentHtml, "text/html");
  const text = doc.body.textContent ?? "";
  return Array.from(text.matchAll(/Output:?\s*([^\n]+)/g), m => m[1].trim());
}

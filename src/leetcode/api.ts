// ============================================================================
// LeetCode problem source
// Uses LeetCode's (unofficial) GraphQL endpoint via the Vite proxy at
// /api/leetcode (see vite.config.ts). Read-only, no auth: free problems only.
// ============================================================================

import { SupportedLanguage, TestCase } from "../contracts";
import { AnswerRules, answerRules } from "./answerRules";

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

/** Function signature from LeetCode's metaData (plain function or design class). */
export interface ProblemMeta {
  name?: string;
  params?: { name: string; type: string }[];
  return?: { type: string };
  /** For in-place functions: the answer is this parameter after the call. */
  output?: {
    paramindex: number;
    /** "ret": only the first k items count, where k is the returned number */
    size?: string;
  };
  /** How to compare answers (strictly if missing) */
  rules?: AnswerRules;
  /** Design problems ("implement the LRUCache class") */
  classname?: string;
  /** Constructor parameters (LeetCode's metaData calls this "constructor"). */
  ctorParams?: { name: string; type: string }[];
  methods?: { name: string; params: { name: string; type: string }[]; return: { type: string } }[];
  /** Function signature for System Design / SQL etc. that ProveCode can't run */
  manual?: boolean;
}

export interface ProblemDetail extends ProblemSummary {
  contentHtml: string | null; // null for premium problems
  hints: string[];
  testCases: TestCase[];
  /** Raw argument values per test case (one JSON value per parameter), aligned with testCases. */
  caseArgs: string[][];
  meta: ProblemMeta | null;
  snippets: Partial<Record<SupportedLanguage, string>>;
  url: string;
}

export type SortField = "FRONTEND_ID" | "AC_RATE" | "DIFFICULTY";

export interface ProblemFilters {
  search?: string;
  difficulty?: Difficulty | "";
  /** "" (all), "algorithms", "database", "shell", "concurrency", "javascript", "pandas" */
  category?: string;
  /** topic tag slug, e.g. "array" */
  tag?: string;
  orderBy?: SortField;
  sortOrder?: "ASCENDING" | "DESCENDING";
}

export interface ProblemListQuery extends ProblemFilters {
  skip: number;
  limit: number;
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
query problemList($categorySlug: String, $skip: Int, $limit: Int, $filters: QuestionListFilterInput) {
  questionList(categorySlug: $categorySlug, limit: $limit, skip: $skip, filters: $filters) {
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

function toFilterInput(f: ProblemFilters): Record<string, unknown> {
  const filters: Record<string, unknown> = {};
  if (f.search?.trim()) filters.searchKeywords = f.search.trim();
  if (f.difficulty) filters.difficulty = f.difficulty.toUpperCase();
  if (f.tag) filters.tags = [f.tag];
  if (f.orderBy) {
    filters.orderBy = f.orderBy;
    filters.sortOrder = f.sortOrder ?? "ASCENDING";
  }
  return filters;
}

export async function fetchProblemList(query: ProblemListQuery): Promise<ProblemListPage> {
  const data = await gql<{ questionList: { totalNum: number; data: any[] } }>(LIST_QUERY, {
    categorySlug: query.category ?? "",
    skip: query.skip,
    limit: query.limit,
    filters: toFilterInput(query)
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
    ...parseTestCases(q.titleSlug, q.exampleTestcases ?? "", q.metaData, q.content ?? ""),
    snippets,
    url: `https://leetcode.com/problems/${q.titleSlug}/`
  };
}

/**
 * LeetCode gives example inputs as newline-separated values (one line per
 * parameter) and only states the expected outputs inside the description
 * HTML, so outputs are matched up from the "Output:" lines in the content.
 */
function parseTestCases(
  slug: string, exampleTestcases: string, metaDataJson: string | null, contentHtml: string
): { testCases: TestCase[]; caseArgs: string[][]; meta: ProblemMeta | null } {
  let meta: ProblemMeta | null = null;
  try {
    const raw = metaDataJson ? JSON.parse(metaDataJson) : null;
    if (raw?.classname) {
      // "constructor" clashes with Object.prototype.constructor; rename it
      raw.ctorParams = raw.constructor?.params ?? [];
      delete raw.constructor;
    }
    meta = raw;
  } catch {
    /* unknown signature: cases fall back to one value each */
  }

  const lines = exampleTestcases.split("\n").filter(l => l.length > 0);
  // Design problems take two lines per case: method names, then arguments.
  const paramNames = meta?.classname ? ["operations", "arguments"] : (meta?.params ?? []).map(p => p.name);
  const perCase = Math.max(paramNames.length, 1);
  const text = new DOMParser().parseFromString(contentHtml, "text/html").body.textContent ?? "";
  const outputs = extractOutputs(text);
  if (meta) meta.rules = answerRules(slug, text, meta.return?.type);

  const testCases: TestCase[] = [];
  const caseArgs: string[][] = [];
  for (let i = 0; i + perCase <= lines.length; i += perCase) {
    const values = lines.slice(i, i + perCase);
    const input = paramNames.length
      ? values.map((v, j) => `${paramNames[j]} = ${v}`).join("\n")
      : values.join("\n");
    testCases.push({ id: `tc-${testCases.length + 1}`, input, expectedOutput: expectedAnswer(outputs[testCases.length] ?? "", meta) });
    caseArgs.push(values);
  }
  return { testCases, caseArgs, meta };
}

/** "2, nums = [2,2,_,_]" (return k, change nums in place) means the first k items: [2,2]. */
function expectedAnswer(output: string, meta: ProblemMeta | null): string {
  if (meta?.output?.size !== "ret") return output;
  const inPlace = /^(\d+),\s*\w+\s*=\s*\[(.*)\]$/.exec(output);
  return inPlace ? `[${inPlace[2].split(",").slice(0, Number(inPlace[1])).join(",")}]` : output;
}

function extractOutputs(text: string): string[] {
  return Array.from(text.matchAll(/Output:?\s*([^\n]+)/g), m => m[1].trim());
}

// ----------------------------------------------------------------------------
// Counts and random picks
// ----------------------------------------------------------------------------

const countCache = new Map<string, Promise<Record<string, number>>>();

/**
 * Number of problems matching each named filter set, fetched in a single
 * request (one aliased questionList per entry).
 */
export function fetchCounts(sets: Record<string, ProblemFilters>): Promise<Record<string, number>> {
  const key = JSON.stringify(sets);
  let cached = countCache.get(key);
  if (!cached) {
    const names = Object.keys(sets);
    const vars = names.map((_, i) => `$c${i}: String, $f${i}: QuestionListFilterInput`).join(", ");
    const fields = names.map((_, i) =>
      `n${i}: questionList(categorySlug: $c${i}, limit: 1, skip: 0, filters: $f${i}) { totalNum }`).join("\n");
    const variables: Record<string, unknown> = {};
    names.forEach((name, i) => {
      variables[`c${i}`] = sets[name].category ?? "";
      variables[`f${i}`] = toFilterInput(sets[name]);
    });
    cached = gql<Record<string, { totalNum: number }>>(`query counts(${vars}) {\n${fields}\n}`, variables)
      .then(data => Object.fromEntries(names.map((name, i) => [name, data[`n${i}`].totalNum])));
    countCache.set(key, cached);
    cached.catch(() => countCache.delete(key));
  }
  return cached;
}

const RANDOM_QUERY = `
query random($categorySlug: String, $filters: QuestionListFilterInput) {
  randomQuestion(categorySlug: $categorySlug, filters: $filters) { titleSlug }
}`;

/** Slug of a random problem matching the filters. */
export async function fetchRandomSlug(f: ProblemFilters = {}): Promise<string> {
  const { orderBy, sortOrder, ...rest } = f;
  const data = await gql<{ randomQuestion: { titleSlug: string } | null }>(RANDOM_QUERY, {
    categorySlug: rest.category ?? "",
    filters: toFilterInput(rest)
  });
  if (!data.randomQuestion) throw new Error("No problem matches these filters");
  return data.randomQuestion.titleSlug;
}

export interface DailyChallenge {
  date: string; // YYYY-MM-DD (UTC)
  problem: Pick<ProblemSummary, "frontendId" | "title" | "slug" | "difficulty">;
}

/** Today's daily challenge problem. */
export async function fetchDaily(): Promise<DailyChallenge> {
  const data = await gql<{ activeDailyCodingChallengeQuestion: any }>(
    `{ activeDailyCodingChallengeQuestion { date question { questionFrontendId title titleSlug difficulty } } }`, {},
    Promise.resolve({
      activeDailyCodingChallengeQuestion: {
        date: new Date().toISOString().split('T')[0],
        question: { questionFrontendId: "1", title: "Two Sum", titleSlug: "two-sum", difficulty: "Easy" }
      }
    })
  );
  const d = data.activeDailyCodingChallengeQuestion;
  return {
    date: d.date,
    problem: { frontendId: d.question.questionFrontendId, title: d.question.title, slug: d.question.titleSlug, difficulty: d.question.difficulty }
  };
}

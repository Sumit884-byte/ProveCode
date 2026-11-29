// ============================================================================
// Every GraphQL query the app sends to LeetCode. The Vercel function
// (api/leetcode.ts) only forwards these exact queries, so keep them all here
// and this file free of imports.
// ============================================================================

export const LIST_QUERY = `
query problemList($categorySlug: String, $skip: Int, $limit: Int, $filters: QuestionListFilterInput) {
  questionList(categorySlug: $categorySlug, limit: $limit, skip: $skip, filters: $filters) {
    totalNum
    data {
      questionFrontendId title titleSlug difficulty isPaidOnly acRate
      topicTags { name }
    }
  }
}`;

export const DETAIL_QUERY = `
query problem($titleSlug: String!) {
  question(titleSlug: $titleSlug) {
    questionFrontendId title titleSlug difficulty isPaidOnly acRate
    content exampleTestcases metaData hints
    topicTags { name }
    codeSnippets { langSlug code }
  }
}`;

export const RANDOM_QUERY = `
query random($categorySlug: String, $filters: QuestionListFilterInput) {
  randomQuestion(categorySlug: $categorySlug, filters: $filters) { titleSlug }
}`;

export const DAILY_QUERY =
  "{ activeDailyCodingChallengeQuestion { date question { questionFrontendId title titleSlug difficulty } } }";

/** Most filter sets one counts query may cover. */
export const MAX_COUNTS = 40;

/** Counts for several filter sets in one request: one aliased field each. */
export function countsQuery(size: number): string {
  const indexes = Array.from({ length: size }, (_, i) => i);
  const variables = indexes.map(i => `$c${i}: String, $f${i}: QuestionListFilterInput`).join(", ");
  const fields = indexes.map(i =>
    `n${i}: questionList(categorySlug: $c${i}, limit: 1, skip: 0, filters: $f${i}) { totalNum }`).join("\n");
  return `query counts(${variables}) {\n${fields}\n}`;
}

// ============================================================================
// Vercel function for /api/leetcode: forwards the app's own LeetCode queries.
// (Locally, Vite's proxy does this: see vite.config.ts.) LeetCode has no
// official API and may block this at any time; the leetcode_catalog flag
// turns the library off.
//
// It isn't an open proxy: only exact queries from queries.ts, with small
// requests and short lists, are forwarded. The origin check stops other
// websites' pages from using it, but scripts can fake the header.
// ============================================================================

import { DAILY_QUERY, DETAIL_QUERY, LIST_QUERY, MAX_COUNTS, RANDOM_QUERY, countsQuery } from "../src/leetcode/queries.js";

const MAX_BODY = 10_000; // characters
const MAX_LIST = 50;
const TIMEOUT_MS = 10_000;

const ALLOWED = new Set([
  LIST_QUERY, DETAIL_QUERY, RANDOM_QUERY, DAILY_QUERY,
  ...Array.from({ length: MAX_COUNTS }, (_, i) => countsQuery(i + 1))
]);

function reply(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const refuse = (status: number, message: string) => reply(status, { errors: [{ message }] });

function isSameOrigin(request: Request): boolean {
  try {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    return new URL(request.headers.get("origin") ?? "").host === host;
  } catch {
    return false; // no origin, or not a URL
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return refuse(403, "Requests must come from this site");
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return refuse(413, "The request is too large");

  let query: unknown, variables: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return refuse(413, "The request is too large");
    const body = JSON.parse(text);
    query = body?.query;
    variables = body?.variables ?? {};
  } catch {
    return refuse(400, "The request isn't valid JSON");
  }
  if (typeof query !== "string" || !ALLOWED.has(query) || typeof variables !== "object" || Array.isArray(variables)) {
    return refuse(400, "This query isn't allowed");
  }
  if (query === LIST_QUERY) {
    const { limit, skip } = variables;
    const valid = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
    if (!valid(limit, 1, MAX_LIST) || !valid(skip, 0, 10_000)) return refuse(400, "This list range isn't allowed");
  }

  try {
    const response = await fetch("https://leetcode.com/graphql", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://leetcode.com",
        Referer: "https://leetcode.com/problemset/"
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (!response.ok) return refuse(502, `LeetCode refused the request (HTTP ${response.status})`);
    return reply(200, await response.json()); // fails if LeetCode sends a web page instead
  } catch {
    return refuse(502, "LeetCode couldn't be reached");
  }
}

// ============================================================================
// Apply one candidate edit and check the result: exactly one line changed,
// the mutated code still parses, and the edited expression kept its shape.
// ============================================================================

import type { SupportedLanguage } from "../contracts";
import { parseSource } from "./parser";
import type { AppliedMutation, MutationCandidate, ParsedSource, SyntaxNode } from "./types";

/** Splice the edit in and record the 1-indexed line it's on. Null if it isn't a single-line change. */
export function applyCandidate(code: string, candidate: MutationCandidate): AppliedMutation | null {
  const { start, end, replacement } = candidate;
  if (start < 0 || end < start || end > code.length) return null;
  // The reported expression (and the re-parse check) must contain the edit
  if (candidate.anchorStart < 0 || candidate.anchorStart > start || end > candidate.anchorEnd || candidate.anchorEnd > code.length) {
    return null;
  }
  const mutatedCode = code.slice(0, start) + replacement + code.slice(end);
  if (mutatedCode === code) return null;

  const brokenLine = code.slice(0, start).split("\n").length;
  const before = code.split("\n");
  const after = mutatedCode.split("\n");
  if (!isSingleLineChange(before, after, brokenLine)) return null;
  const delta = replacement.length - (end - start);
  return {
    candidate,
    mutatedCode,
    brokenLine,
    column: start - (code.lastIndexOf("\n", start - 1) + 1) + 1,
    originalLineText: before[brokenLine - 1],
    mutatedLineText: after[brokenLine - 1],
    originalExpression: code.slice(candidate.anchorStart, candidate.anchorEnd),
    mutatedExpression: mutatedCode.slice(candidate.anchorStart, candidate.anchorEnd + delta)
  };
}

/** True when the line counts match and only `line` (1-indexed) differs. */
export function isSingleLineChange(before: string[], after: string[], line: number): boolean {
  if (before.length !== after.length || line < 1 || line > before.length) return false;
  for (let i = 0; i < before.length; i++) {
    const same = before[i] === after[i];
    if (i === line - 1 ? same : !same) return false;
  }
  return true;
}

export type SyntaxCheck = { ok: true } | { ok: false; reason: string };

/**
 * Re-parse the mutated code. It must have no syntax errors, and a node of
 * the candidate's expected type must span exactly the edited expression, so
 * the edit can't have regrouped the operators around it.
 */
export async function checkMutatedSyntax(language: SupportedLanguage, mutation: AppliedMutation): Promise<SyntaxCheck> {
  const parsed = await parseSource(language, mutation.mutatedCode);
  if (!parsed.ok) return { ok: false, reason: parsed.message };
  const source = parsed.source;
  try {
    const c = mutation.candidate;
    const delta = c.replacement.length - (c.end - c.start);
    const start = c.anchorStart, end = c.anchorEnd + delta;
    if (!hasNodeSpanning(source, source.root, start, end, c.expectedType)) {
      return { ok: false, reason: `After the edit, "${source.code.slice(start, end)}" no longer parses as a ${c.expectedType}.` };
    }
    return { ok: true };
  } finally {
    source.dispose();
  }
}

function hasNodeSpanning(source: ParsedSource, node: SyntaxNode, start: number, end: number, type: string): boolean {
  const s = source.start(node), e = source.end(node);
  if (s > start || e < end) return false;
  if (s === start && e === end && node.type === type) return true;
  return node.children.some(child => !!child && hasNodeSpanning(source, child, start, end, type));
}

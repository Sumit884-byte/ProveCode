// ============================================================================
// Boss Round: "what does your code return for this input?" Inputs are small
// changes to the problem's examples, and the right answer comes from really
// running the learner's own code, so no AI is needed to ask or to grade.
// ============================================================================

import type { ProblemMeta } from "../leetcode/api";
import { outputsMatch, type RunResult } from "../runner/run";

const MAX_CANDIDATES = 8;
const MAX_INPUT = 200;  // characters: it has to be traceable by hand
const MAX_OUTPUT = 80;

export interface Prediction {
  args: string[];
  output: string;
}

/**
 * Pick an input and work out the answer by running the learner's code.
 * Null if no candidate gives a usable output.
 * @param run runs the learner's code on these inputs
 */
export async function makePrediction(
  meta: ProblemMeta | null, caseArgs: string[][], run: (cases: string[][]) => Promise<RunResult>
): Promise<Prediction | null> {
  if (!meta) return null;
  const candidates = makeCandidates(meta, caseArgs);
  if (!candidates.length) return null;

  // The examples run too, so answers already shown on the page can be avoided
  let result = await run([...candidates, ...caseArgs]);
  let offset = candidates.length;
  let usable = candidates;
  if (!result.cases.length) {
    // One bad input (e.g. an endless loop) fails the whole run: try a few alone
    for (const candidate of candidates.slice(0, 3)) {
      result = await run([candidate]);
      if (result.cases.length) {
        usable = [candidate];
        offset = 1;
        break;
      }
    }
  }

  const known = result.cases.slice(offset).map(c => c.output);
  const predictions = usable.flatMap((args, i) => {
    const output = result.cases[i]?.output;
    return output && isFair(output, meta) ? [{ args, output }] : [];
  });
  return predictions.find(p => !known.some(k => k !== null && outputsMatch(k, p.output))) ?? predictions[0] ?? null;
}

/** Short enough to type, and not undefined/NaN (both come back as null) from an input the code can't handle. */
function isFair(output: string, meta: ProblemMeta): boolean {
  if (output.length > MAX_OUTPUT) return false;
  return !!meta.classname || meta.return?.type === "TreeNode" || !output.includes("null");
}

function makeCandidates(meta: ProblemMeta, caseArgs: string[][]): string[][] {
  const seen = new Set(caseArgs.map(args => JSON.stringify(args)));
  const out: string[][] = [];
  for (let attempt = 0; attempt < 60 && out.length < MAX_CANDIDATES && caseArgs.length; attempt++) {
    const base = pick(caseArgs);
    let args: string[] | null = null;
    try {
      args = meta.classname ? changeOperations(base) : changeOneArgument(meta, base);
    } catch {
      /* not JSON: can't change this example */
    }
    if (!args || args.join("").length > MAX_INPUT || seen.has(JSON.stringify(args))) continue;
    seen.add(JSON.stringify(args));
    out.push(args);
  }
  return out;
}

const randomInt = (n: number) => Math.floor(Math.random() * n);
const pick = <T>(items: T[]): T => items[randomInt(items.length)];

/** Design problems: leave out one call (never the constructor). */
function changeOperations([opsText, argsText]: string[]): string[] | null {
  const ops = JSON.parse(opsText) as unknown[], args = JSON.parse(argsText) as unknown[];
  if (ops.length < 4) return null;
  const drop = 1 + randomInt(ops.length - 1);
  const without = (list: unknown[]) => JSON.stringify(list.filter((_, i) => i !== drop));
  return [without(ops), without(args)];
}

function changeOneArgument(meta: ProblemMeta, base: string[]): string[] | null {
  const index = randomInt(base.length);
  const changed = change(JSON.parse(base[index]), meta.params?.[index]?.type ?? "");
  return changed === undefined ? null : base.map((value, i) => (i === index ? JSON.stringify(changed) : value));
}

/** A small change that keeps the value's type, sign and sorted order; undefined if there isn't one. */
function change(value: unknown, type: string): unknown {
  if (typeof value === "boolean") return !value;
  if (typeof value === "number") {
    if (!Number.isInteger(value)) return undefined;
    const next = value + pick([-2, -1, 1, 2]);
    return (value > 0 && next <= 0) || (value === 0 && next < 0) ? value + 1 : next;
  }
  if (typeof value === "string") {
    if (value.length < 2) return undefined;
    const i = randomInt(value.length);
    return value.slice(0, i) + value.slice(i + 1);
  }
  if (!Array.isArray(value) || value.length < 2) return undefined;
  if (type === "TreeNode") return value.slice(0, -1); // dropping any other node would reshape the tree

  const numbers = value.every(item => typeof item === "number") ? (value as number[]) : null;
  const isSorted = !!numbers && numbers.every((n, i) => i === 0 || numbers[i - 1] <= n);
  if (numbers && !isSorted && Math.random() < 0.5) {
    const swapped = [...numbers];
    const i = randomInt(swapped.length - 1);
    [swapped[i], swapped[i + 1]] = [swapped[i + 1], swapped[i]];
    return swapped;
  }
  const drop = randomInt(value.length);
  return value.filter((_, i) => i !== drop);
}

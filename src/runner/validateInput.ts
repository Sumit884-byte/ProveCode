// ============================================================================
// Check a custom testcase against the problem's signature before running it.
// ============================================================================

import type { ProblemMeta } from "../leetcode/api";

/** For each argument, what's wrong with it, or null if it's fine. */
export function validateCase(meta: ProblemMeta, args: string[]): (string | null)[] {
  if (meta.classname) return validateDesignCase(meta, args);
  return (meta.params ?? []).map((param, i) => {
    const parsed = parse(args[i] ?? "");
    return parsed.ok ? typeError(param.type, parsed.value) : parsed.error;
  });
}

function parse(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  if (!text.trim()) return { ok: false, error: "Enter a value." };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, error: 'Not valid JSON. Examples: 5, "text", [1, 2, 3].' };
  }
}

function typeError(type: string, value: unknown): string | null {
  const list = /^list<(.*)>$/.exec(type);
  const item = list ? list[1] : type.endsWith("[]") ? type.slice(0, -2) : null;
  if (item !== null) {
    if (!Array.isArray(value)) return "Enter an array, such as [1, 2, 3].";
    for (let i = 0; i < value.length; i++) {
      const error = typeError(item, value[i]);
      if (error) return `Item ${i + 1}: ${error}`;
    }
    return null;
  }
  switch (type) {
    case "integer":
    case "long":
      return Number.isInteger(value) ? null : "Enter a whole number.";
    case "double":
    case "float":
      return typeof value === "number" ? null : "Enter a number.";
    case "boolean":
      return typeof value === "boolean" ? null : "Enter true or false.";
    case "string":
      return typeof value === "string" ? null : 'Enter text in double quotes, such as "abc".';
    case "character":
      return typeof value === "string" && value.length === 1 ? null : 'Enter one character in double quotes, such as "a".';
    case "ListNode":
      return Array.isArray(value) && value.every(Number.isInteger) ? null : "Enter the list as an array of whole numbers.";
    case "TreeNode":
      return Array.isArray(value) && value.every(v => v === null || Number.isInteger(v))
        ? null : "Enter the tree as an array of whole numbers and nulls.";
    default:
      return null; // a type we don't know: let the run decide
  }
}

function validateDesignCase(meta: ProblemMeta, [opsText = "", argsText = ""]: string[]): (string | null)[] {
  const ops = parse(opsText), args = parse(argsText);
  if (!ops.ok || !args.ok) return [ops.ok ? null : ops.error, args.ok ? null : args.error];
  const opNames = ops.value, argLists = args.value;
  if (!Array.isArray(opNames) || opNames[0] !== meta.classname) {
    return [`Enter an array that starts with "${meta.classname}".`, null];
  }
  const unknown = opNames.slice(1).find(op => !meta.methods?.some(m => m.name === op));
  if (unknown !== undefined) return [`Unknown method: ${JSON.stringify(unknown)}.`, null];
  if (!Array.isArray(argLists) || argLists.length !== opNames.length || !argLists.every(Array.isArray)) {
    return [null, `Enter one array of arguments per operation (${opNames.length}).`];
  }
  for (let i = 0; i < opNames.length; i++) {
    const params = (i === 0 ? meta.ctorParams : meta.methods?.find(m => m.name === opNames[i])?.params) ?? [];
    if (argLists[i].length !== params.length) return [null, `${opNames[i]} takes ${params.length} argument(s).`];
    for (let j = 0; j < params.length; j++) {
      const error = typeError(params[j].type, argLists[i][j]);
      if (error) return [null, `${opNames[i]}: ${error}`];
    }
  }
  return [null, null];
}

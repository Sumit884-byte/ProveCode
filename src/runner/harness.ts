// ============================================================================
// Test harness generation
// Wraps the learner's code in a driver program for its language. The driver
// reads {meta, cases} as JSON on stdin, calls the function (or design class)
// for every case, captures that case's stdout, and prints one marker line:
//   __PROVECODE_RESULT__[{ok, output, stdout, error, ms}, ...]
// ============================================================================

import type { SupportedLanguage } from "../contracts";
import type { ProblemMeta } from "../leetcode/api";

export const RESULT_MARKER = "__PROVECODE_RESULT__";

export interface HarnessProgram {
  language: string; // Piston language name
  fileName: string;
  source: string;
  /** Lines before the learner's code, for mapping error line numbers back */
  lineOffset: number;
  /** Number of lines of the learner's code */
  codeLines: number;
}

/** Whether code runs in the browser instead of on Piston (see browserRunner.ts). */
export const USES_BROWSER_RUNNER = import.meta.env.VITE_RUNNER === "browser";

/** Languages the harness can drive today. */
export const RUNNABLE_LANGUAGES: SupportedLanguage[] = USES_BROWSER_RUNNER
  ? ["javascript", "typescript"] : ["javascript", "typescript", "python"];

const SUPPORTED_TYPES = /^(integer|long|double|float|boolean|string|character|ListNode|TreeNode|void)(\[\])*$|^list<.*>$/;

const LANGUAGE_NAMES: Record<SupportedLanguage, string> = {
  javascript: "JavaScript", typescript: "TypeScript", python: "Python", java: "Java", cpp: "C++"
};

/**
 * Why this problem can't be run in this language, or null if it can.
 * @param allowed languages currently allowed to run (e.g. from a feature
 *   flag); only languages with a harness can ever run.
 */
export function unsupportedReason(
  language: SupportedLanguage, meta: ProblemMeta | null, allowed: readonly string[] = RUNNABLE_LANGUAGES
): string | null {
  const runnable = RUNNABLE_LANGUAGES.filter(l => allowed.includes(l));
  if (!runnable.includes(language)) {
    const options = runnable.map(l => LANGUAGE_NAMES[l]).join(", ");
    const why = RUNNABLE_LANGUAGES.includes(language) ? "is turned off right now"
      : USES_BROWSER_RUNNER && language === "python" ? "isn't available on this hosted version"
      : "isn't supported yet";
    return `Running ${LANGUAGE_NAMES[language]} code ${why}.${options ? ` Switch to ${options} to run tests.` : ""}`;
  }
  if (!meta || meta.manual) return "This problem's format can't be run automatically.";
  const types = meta.classname
    ? [...(meta.ctorParams ?? []), ...(meta.methods ?? []).flatMap(m => [...m.params, m.return])].map(p => p.type)
    : [...(meta.params ?? []), meta.return ?? { type: "void" }].map(p => p.type);
  const bad = types.find(t => !SUPPORTED_TYPES.test(t));
  return bad ? `Problems using the type "${bad}" can't be run yet.` : null;
}

/**
 * Wrap code in the driver for its language. TypeScript must already be
 * compiled to JavaScript (see typescript.ts); it runs on the Node runtime.
 */
export function buildProgram(language: SupportedLanguage, code: string): HarnessProgram {
  const wrap = (pistonLanguage: string, fileName: string, prelude: string, driver: string): HarnessProgram => ({
    language: pistonLanguage,
    fileName,
    source: `${prelude}\n${code}\n${driver}`,
    lineOffset: prelude.split("\n").length,
    codeLines: code.split("\n").length
  });
  switch (language) {
    case "javascript":
    case "typescript":
      return wrap("javascript", "solution.js", JS_PRELUDE, JS_DRIVER);
    case "python":
      return wrap("python", "solution.py", PY_PRELUDE, PY_DRIVER);
    default:
      throw new Error(`No harness for ${language}`);
  }
}

// ----------------------------------------------------------------------------
// JavaScript / TypeScript
// ----------------------------------------------------------------------------

const JS_PRELUDE = `
function ListNode(val, next) { this.val = (val === undefined ? 0 : val); this.next = (next === undefined ? null : next); }
function TreeNode(val, left, right) { this.val = (val === undefined ? 0 : val); this.left = (left === undefined ? null : left); this.right = (right === undefined ? null : right); }
`;

// Untyped on purpose: Piston's tsc runs without noImplicitAny, so this is
// valid TypeScript and JavaScript alike. Direct eval sees the module scope,
// which is how the learner's top-level function/class is found by name.
const JS_DRIVER = `
;(function () {
  const __fs = eval('require')('fs');
  const __input = JSON.parse(__fs.readFileSync(0, 'utf8'));
  const __meta = __input.meta;
  const __toList = (a) => { let h = null; for (let i = a.length - 1; i >= 0; i--) h = new ListNode(a[i], h); return h; };
  const __fromList = (h) => { const out = []; let n = h, g = 0; while (n && g++ < 1000000) { out.push(n.val); n = n.next; } return out; };
  const __toTree = (a) => {
    if (!a.length || a[0] === null) return null;
    const root = new TreeNode(a[0]); const q = [root]; let i = 1;
    while (q.length && i < a.length) {
      const n = q.shift();
      if (i < a.length && a[i] !== null) { n.left = new TreeNode(a[i]); q.push(n.left); } i++;
      if (i < a.length && a[i] !== null) { n.right = new TreeNode(a[i]); q.push(n.right); } i++;
    }
    return root;
  };
  const __fromTree = (r) => {
    const out = []; const q = [r];
    while (q.length) { const n = q.shift(); if (n) { out.push(n.val); q.push(n.left, n.right); } else out.push(null); }
    while (out.length && out[out.length - 1] === null) out.pop();
    return out;
  };
  const __in = (t, v) => t === 'ListNode' ? __toList(v) : t === 'TreeNode' ? __toTree(v) : v;
  const __out = (t, v) => t === 'ListNode' ? __fromList(v) : t === 'TreeNode' ? __fromTree(v) : v;
  const __log = console.log;
  const __results = [];
  for (const raw of __input.cases) {
    let stdout = '';
    console.log = (...a) => { stdout += a.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ') + '\\n'; };
    const t0 = Date.now();
    try {
      let output;
      if (__meta.classname) {
        const ops = JSON.parse(raw[0]), args = JSON.parse(raw[1]);
        const Cls = eval(__meta.classname);
        let obj = null; output = [];
        ops.forEach((op, i) => {
          if (i === 0) { obj = new Cls(...args[0].map((v, j) => __in((__meta.ctorParams[j] || {}).type, v))); output.push(null); return; }
          const m = (__meta.methods || []).find(x => x.name === op);
          const r = obj[op](...args[i].map((v, j) => __in(m && m.params[j] ? m.params[j].type : '', v)));
          output.push(r === undefined ? null : __out(m ? m.return.type : '', r));
        });
      } else {
        const fn = eval(__meta.name);
        const args = raw.map((s, j) => __in(__meta.params[j].type, JSON.parse(s)));
        const r = fn(...args);
        output = __meta.output
          ? __out(__meta.params[__meta.output.paramindex].type, __meta.output.size === 'ret'
            ? (Number.isInteger(r) && r >= 0 && r <= args[__meta.output.paramindex].length ? args[__meta.output.paramindex].slice(0, r) : r)
            : args[__meta.output.paramindex])
          : __out(__meta.return.type, r);
      }
      __results.push({ ok: true, output: JSON.stringify(output === undefined ? null : output), stdout, ms: Date.now() - t0 });
    } catch (e) {
      __results.push({ ok: false, error: String((e && e.stack) || e), stdout, ms: Date.now() - t0 });
    }
  }
  console.log = __log;
  __log('\\n${RESULT_MARKER}' + JSON.stringify(__results));
})();
`;

// ----------------------------------------------------------------------------
// Python
// ----------------------------------------------------------------------------

// Mirrors the modules LeetCode's Python environment pre-imports.
const PY_PRELUDE = `
from typing import *
import sys, json, io, time, math, heapq, bisect, itertools, functools, string, re, collections, traceback
from collections import *
from functools import *
from itertools import *
from heapq import *
from bisect import *
from math import inf

class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next

class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right
`;

const PY_DRIVER = `

def __pc_main():
    data = json.loads(sys.stdin.read())
    meta = data["meta"]

    def to_list(a):
        head = None
        for v in reversed(a):
            head = ListNode(v, head)
        return head

    def from_list(h):
        out, g = [], 0
        while h is not None and g < 1000000:
            out.append(h.val); h = h.next; g += 1
        return out

    def to_tree(a):
        if not a or a[0] is None:
            return None
        root = TreeNode(a[0]); q = deque([root]); i = 1
        while q and i < len(a):
            n = q.popleft()
            if i < len(a) and a[i] is not None:
                n.left = TreeNode(a[i]); q.append(n.left)
            i += 1
            if i < len(a) and a[i] is not None:
                n.right = TreeNode(a[i]); q.append(n.right)
            i += 1
        return root

    def from_tree(r):
        out, q = [], deque([r])
        while q:
            n = q.popleft()
            if n is None:
                out.append(None)
            else:
                out.append(n.val); q.append(n.left); q.append(n.right)
        while out and out[-1] is None:
            out.pop()
        return out

    def conv_in(t, v):
        return to_list(v) if t == "ListNode" else to_tree(v) if t == "TreeNode" else v

    def conv_out(t, v):
        return from_list(v) if t == "ListNode" else from_tree(v) if t == "TreeNode" else v

    real_stdout = sys.stdout
    results = []
    for raw in data["cases"]:
        buf = io.StringIO()
        sys.stdout = buf
        t0 = time.perf_counter()
        try:
            if meta.get("classname"):
                ops, args = json.loads(raw[0]), json.loads(raw[1])
                cls = globals()[meta["classname"]]
                out, obj = [], None
                for i, op in enumerate(ops):
                    if i == 0:
                        ps = meta.get("ctorParams", [])
                        obj = cls(*[conv_in(ps[j]["type"] if j < len(ps) else "", v) for j, v in enumerate(args[0])])
                        out.append(None)
                        continue
                    m = next((m for m in meta.get("methods", []) if m["name"] == op), None)
                    r = getattr(obj, op)(*[conv_in(m["params"][j]["type"] if m and j < len(m["params"]) else "", v) for j, v in enumerate(args[i])])
                    out.append(None if r is None else conv_out(m["return"]["type"] if m else "", r))
                output = out
            else:
                params = meta["params"]
                args = [conv_in(p["type"], json.loads(s)) for p, s in zip(params, raw)]
                r = getattr(Solution(), meta["name"])(*args)
                if meta.get("output"):
                    k = meta["output"]["paramindex"]
                    output = conv_out(params[k]["type"], args[k])
                    if meta["output"].get("size") == "ret":
                        output = output[:r] if type(r) is int and 0 <= r <= len(output) else r
                else:
                    output = conv_out(meta["return"]["type"], r)
            results.append({"ok": True, "output": json.dumps(output, separators=(",", ":")), "stdout": buf.getvalue(), "ms": round((time.perf_counter() - t0) * 1000)})
        except Exception:
            tb = traceback.format_exc()
            results.append({"ok": False, "error": tb, "stdout": buf.getvalue(), "ms": round((time.perf_counter() - t0) * 1000)})
        finally:
            sys.stdout = real_stdout
    print("\\n${RESULT_MARKER}" + json.dumps(results))

__pc_main()
`;

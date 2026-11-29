// ============================================================================
// Hints worked out from what the learner is doing: their last run, their
// code, the problem's own hints or the Bug Hunt. No AI, and nothing is sent.
// ============================================================================

import type { AdaptiveHintRequest, BugRuleType } from "../contracts";

/** Every hint for this situation, least specific first. */
export function hintsFor(request: AdaptiveHintRequest): string[] {
  if (request.bugHunt) return bugHuntHints(request.bugHunt);
  if (request.predicting) {
    return [
      "Go through your code one line at a time with this exact input, and write down each variable whenever it changes.",
      "For loops, make a table with a row for each pass. Check the first and last passes carefully.",
      "Check what your code returns and in what format: a number, an array or text in quotes."
    ];
  }

  const { currentCode, starterCode = "", lastRun } = request;
  if (!currentCode.trim() || currentCode.trim() === starterCode.trim()) {
    return [...problemHints(request), "Solve the first example by hand, and write down each step. Those steps are your algorithm."];
  }
  if (!lastRun) {
    return [...codeHints(request), "Run your code to get hints about the test that fails.", ...problemHints(request)];
  }

  switch (lastRun.verdict) {
    case "Accepted":
      return ["Every test passes. Before you submit, make sure you can explain why each line is needed: the Bug Hunt will check."];
    case "Compile Error":
      return [`Start with the first error, because later ones are often caused by it: ${firstLine(lastRun.message)}`];
    case "Runtime Error":
      return [
        `Your code crashed: ${firstLine(lastRun.message)}`,
        crashHint(lastRun.message ?? ""),
        ...codeHints(request)
      ];
    case "Time Limit Exceeded":
      return [
        "Your code didn't finish. First check that every loop gets closer to ending each time, and that recursion reaches its base case.",
        "If it does end, look for nested loops that repeat work. Could you save earlier results in a map or set?",
        ...problemHints(request)
      ];
    case "Wrong Answer":
      return [
        `One test fails. For ${lastRun.input}, expected ${lastRun.expected} but got ${lastRun.output}. Follow your code with that input.`,
        ...differenceHints(lastRun.expected ?? "", lastRun.output ?? ""),
        ...codeHints(request),
        ...problemHints(request)
      ];
    default:
      return problemHints(request);
  }
}

const firstLine = (text?: string | null) =>
  (text ?? "").split("\n").map(line => line.trim()).filter(Boolean)
    .find(line => !/^(Traceback|File |at )/.test(line) && /error/i.test(line))
  ?? (text ?? "").split("\n").find(line => line.trim())?.trim() ?? "no details";

function crashHint(message: string): string {
  if (/undefined|null|NoneType/.test(message)) return "Something is undefined, null or None when you use it. Is an index past the end, a lookup missing, or a node empty?";
  if (/IndexError|out of range/.test(message)) return "An index is past the end of a list. Check the first and last value of every index you use.";
  if (/KeyError/.test(message)) return "A key isn't in your dictionary. Check for it first, or use a default value.";
  if (/call stack|RecursionError/i.test(message)) return "The recursion never stops. Check the base case, and that every call gets closer to it.";
  if (/is not defined|NameError/.test(message)) return "A name isn't defined there. Check its spelling and where you create it.";
  return "Check the values on the line named in the error, just before it runs.";
}

function differenceHints(expectedText: string, outputText: string): string[] {
  let expected: unknown, output: unknown;
  try {
    expected = JSON.parse(expectedText);
    output = JSON.parse(outputText);
  } catch {
    return [];
  }
  if (output === null) return ["Your code returned nothing for this input. Does every path end with a return?"];
  if (Array.isArray(expected) && Array.isArray(output)) {
    if (expected.length !== output.length) {
      return [`Your answer has ${output.length} item(s), but ${expected.length} are expected. Check when items are added and where your loops start and stop.`];
    }
    const wrong = expected.findIndex((item, i) => JSON.stringify(item) !== JSON.stringify((output as unknown[])[i]));
    return wrong < 0 ? [] : [`The first difference is at index ${wrong}. What is your code doing when it sets that item?`];
  }
  if (typeof expected !== typeof output) return [`The answer should be a ${typeof expected}, but your code returned a ${typeof output}.`];
  if (typeof expected === "number" && typeof output === "number" && Math.abs(expected - output) === 1) {
    return ["You're off by exactly 1. Check your starting value and whether each loop includes its last step."];
  }
  return [];
}

/** Things worth a second look in the code itself. */
function codeHints({ currentCode }: AdaptiveHintRequest): string[] {
  const hints: string[] = [];
  if (/<=\s*\w+\.length\b(?!\s*-)/.test(currentCode) || /range\([^)]*len\([^)]*\)\s*\+\s*1/.test(currentCode)) {
    hints.push("One of your loops goes up to and including the length, but the last index is the length minus 1.");
  }
  if (/\b(if|while)\s*\(\s*[\w.[\]]+\s*=(?![=>])/.test(currentCode)) {
    hints.push("One of your conditions uses a single =, which sets a value instead of comparing. Did you mean === ?");
  }
  if (!/\breturn\b/.test(currentCode) && !/\bprint\b|console\.log/.test(currentCode)) {
    hints.push("There's no return in your code. Unless this problem changes its input directly, it needs one.");
  }
  return hints;
}

function problemHints({ problemHints: own = [], topics = [] }: AdaptiveHintRequest): string[] {
  const hints = own.map(html => new DOMParser().parseFromString(html, "text/html").body.textContent?.trim() ?? "").filter(Boolean);
  if (!hints.length && topics.length) hints.push(`This problem's topics are ${topics.join(", ")}. Which of them fits what you have to find?`);
  return hints;
}

const RULE_HINTS: Record<BugRuleType, string> = {
  OFF_BY_ONE: "The bug is about where something stops. Check your loop limits and lengths.",
  OPERATOR_FLIP: "The bug is an operator or function that now does the opposite. Check comparisons, && and ||, and min and max.",
  RETURN_TAMPER: "The bug is in what gets returned. Check each return.",
  LOOP_INIT_SHIFT: "The bug is in a starting value. Check what each variable starts as.",
  BOUNDARY_NEGATION: "The bug is in a condition. Check when each branch runs."
};

function bugHuntHints({ rule, input, expected, actual }: NonNullable<AdaptiveHintRequest["bugHunt"]>): string[] {
  return [
    input
      ? `This test now fails. For ${input}, expected ${expected} but got ${actual}. Follow the code with that input.`
      : `The code now ends with: ${actual}. Run it to see more.`,
    RULE_HINTS[rule]
  ];
}

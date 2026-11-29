// ============================================================================
// Mutation rules for JavaScript and TypeScript (tree-sitter-javascript /
// tree-sitter-typescript node types). Each rule looks at one syntax node and
// proposes single-line edits; it never edits comments or strings because it
// only ever touches operator tokens, literals and expressions it matched.
// Add a rule by appending to RULES.
// ============================================================================

import type { BugRuleType } from "../contracts";
import type { GrammarId, MutationCandidate, MutationRule, ParsedSource, SyntaxNode } from "./types";

const JS_GRAMMARS: readonly GrammarId[] = ["javascript", "typescript"];

// ----------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------

function onOneLine(node: SyntaxNode): boolean {
  return node.startPosition.row === node.endPosition.row;
}

/** The anonymous operator token of a binary/unary/assignment expression. */
function operatorToken(node: SyntaxNode): SyntaxNode | null {
  return node.childForFieldName("operator");
}

/** A Tree-sitter `number` node. */
type NumberNode = SyntaxNode & { readonly type: "number" };

/**
 * A non-negative decimal integer literal such as `0` or `42`. The guard
 * narrows to NumberNode, not SyntaxNode: when it's false, a SyntaxNode stays
 * a SyntaxNode (e.g. a `-1` unary_expression) instead of becoming `never`.
 */
function isIntegerLiteral(node: SyntaxNode | null): node is NumberNode {
  return !!node && node.type === "number" && /^(0|[1-9][0-9]*)$/.test(node.text);
}

function isStringish(node: SyntaxNode | null): boolean {
  return !!node && (node.type === "string" || node.type === "template_string");
}

/** Strip any parentheses around an expression. */
function unwrap(node: SyntaxNode | null): SyntaxNode | null {
  let current = node;
  while (current && current.type === "parenthesized_expression") current = current.namedChildren.find(Boolean) ?? null;
  return current;
}

interface EditSpec {
  ruleApplied: BugRuleType;
  ruleId: string;
  /** Node whose text is replaced */
  target: SyntaxNode;
  replacement: string;
  /** Expression whose meaning changes; defaults to target */
  anchor?: SyntaxNode;
  /** Node type the anchor must still have after the edit; defaults to anchor's */
  expectedType?: string;
  description: string;
}

function candidate(source: ParsedSource, spec: EditSpec): MutationCandidate | null {
  const anchor = spec.anchor ?? spec.target;
  if (!onOneLine(anchor) || !onOneLine(spec.target) || /[\r\n]/.test(spec.replacement)) return null;
  if (spec.replacement === spec.target.text) return null;
  return {
    ruleApplied: spec.ruleApplied,
    ruleId: spec.ruleId,
    start: source.start(spec.target),
    end: source.end(spec.target),
    replacement: spec.replacement,
    anchorStart: source.start(anchor),
    anchorEnd: source.end(anchor),
    expectedType: spec.expectedType ?? anchor.type,
    description: spec.description
  };
}

function only(c: MutationCandidate | null): MutationCandidate[] {
  return c ? [c] : [];
}

/** Swap the operator of a binary expression. Same-precedence swaps keep the tree's shape. */
function swapOperator(
  node: SyntaxNode, source: ParsedSource, ruleApplied: BugRuleType, ruleId: string, swaps: Record<string, string>
): MutationCandidate[] {
  if (node.type !== "binary_expression") return [];
  const op = operatorToken(node);
  const to = op ? swaps[op.type] : undefined;
  if (!op || !to) return [];
  return only(candidate(source, {
    ruleApplied, ruleId, target: op, replacement: to, anchor: node,
    description: `${op.type} → ${to}`
  }));
}

// ----------------------------------------------------------------------------
// A. OFF_BY_ONE
// ----------------------------------------------------------------------------

const relationalBoundary: MutationRule = {
  ruleApplied: "OFF_BY_ONE",
  ruleId: "relational-boundary",
  grammars: JS_GRAMMARS,
  match: (node, source) => swapOperator(node, source, "OFF_BY_ONE", "relational-boundary",
    { "<": "<=", ">": ">=", "<=": "<", ">=": ">" })
};

/** `i + 1` → `i` (left operand an identifier or member access) */
const plusOneDropped: MutationRule = {
  ruleApplied: "OFF_BY_ONE",
  ruleId: "plus-one-dropped",
  grammars: JS_GRAMMARS,
  match(node, source) {
    if (node.type !== "binary_expression" || operatorToken(node)?.type !== "+") return [];
    const left = node.childForFieldName("left"), right = node.childForFieldName("right");
    if (!left || right?.text !== "1" || !["identifier", "member_expression"].includes(left.type)) return [];
    return only(candidate(source, {
      ruleApplied: "OFF_BY_ONE", ruleId: "plus-one-dropped", target: node, replacement: left.text,
      expectedType: left.type, description: `${node.text} → ${left.text}`
    }));
  }
};

/** `xs.length - 1` → `xs.length` */
const lengthMinusOneDropped: MutationRule = {
  ruleApplied: "OFF_BY_ONE",
  ruleId: "length-minus-one-dropped",
  grammars: JS_GRAMMARS,
  match(node, source) {
    if (node.type !== "binary_expression" || operatorToken(node)?.type !== "-") return [];
    const left = node.childForFieldName("left"), right = node.childForFieldName("right");
    if (!left || right?.text !== "1" || left.type !== "member_expression") return [];
    if (left.childForFieldName("property")?.text !== "length") return [];
    return only(candidate(source, {
      ruleApplied: "OFF_BY_ONE", ruleId: "length-minus-one-dropped", target: node, replacement: left.text,
      expectedType: left.type, description: `${node.text} → ${left.text}`
    }));
  }
};

// ----------------------------------------------------------------------------
// B. OPERATOR_FLIP
// ----------------------------------------------------------------------------

const logicalFlip: MutationRule = {
  ruleApplied: "OPERATOR_FLIP",
  ruleId: "logical-and-or",
  grammars: JS_GRAMMARS,
  match: (node, source) => swapOperator(node, source, "OPERATOR_FLIP", "logical-and-or", { "&&": "||", "||": "&&" })
};

/** Whether a `+` chain this node belongs to joins strings (then `-` isn't a fair bug). */
function inStringConcatenation(node: SyntaxNode): boolean {
  const isPlus = (n: SyntaxNode | null) => n?.type === "binary_expression" && operatorToken(n)?.type === "+";
  // Climb to the top of the + chain, through parentheses
  let top = node;
  for (let up = top.parent; up && (isPlus(up) || up.type === "parenthesized_expression"); up = up.parent) {
    if (isPlus(up)) top = up;
  }
  const operands = (n: SyntaxNode | null): SyntaxNode[] => {
    const inner = unwrap(n);
    if (!inner) return [];
    if (isPlus(inner)) return [...operands(inner.childForFieldName("left")), ...operands(inner.childForFieldName("right"))];
    return [inner];
  };
  return operands(top).some(isStringish);
}

/** `a + b` → `a - b` and `a - b` → `a + b`, for numbers */
const additiveFlip: MutationRule = {
  ruleApplied: "OPERATOR_FLIP",
  ruleId: "additive-flip",
  grammars: JS_GRAMMARS,
  match(node, source) {
    if (node.type !== "binary_expression") return [];
    const op = operatorToken(node)?.type;
    if (op !== "+" && op !== "-") return [];
    if (inStringConcatenation(node)) return [];
    return swapOperator(node, source, "OPERATOR_FLIP", "additive-flip", { "+": "-", "-": "+" });
  }
};

/** `Math.min(...)` ↔ `Math.max(...)` */
const minMaxFlip: MutationRule = {
  ruleApplied: "OPERATOR_FLIP",
  ruleId: "min-max",
  grammars: JS_GRAMMARS,
  match(node, source) {
    if (node.type !== "call_expression") return [];
    const fn = node.childForFieldName("function");
    if (fn?.type !== "member_expression" || fn.childForFieldName("object")?.text !== "Math") return [];
    const property = fn.childForFieldName("property");
    const to = property?.text === "min" ? "max" : property?.text === "max" ? "min" : null;
    if (!property || !to) return [];
    return only(candidate(source, {
      ruleApplied: "OPERATOR_FLIP", ruleId: "min-max", target: property, replacement: to, anchor: fn,
      description: `Math.${property.text} → Math.${to}`
    }));
  }
};

// ----------------------------------------------------------------------------
// C. RETURN_TAMPER
// ----------------------------------------------------------------------------

function returnedValue(node: SyntaxNode): SyntaxNode | null {
  if (node.type !== "return_statement") return null;
  return node.namedChildren.find(c => c && c.type !== "comment") ?? null;
}

/** `return true` ↔ `return false` */
const returnBoolean: MutationRule = {
  ruleApplied: "RETURN_TAMPER",
  ruleId: "return-boolean",
  grammars: JS_GRAMMARS,
  match(node, source) {
    const value = returnedValue(node);
    if (value?.type !== "true" && value?.type !== "false") return [];
    const to = value.type === "true" ? "false" : "true";
    return only(candidate(source, {
      ruleApplied: "RETURN_TAMPER", ruleId: "return-boolean", target: value, replacement: to,
      expectedType: to, description: `return ${value.text} → return ${to}`
    }));
  }
};

/** `return a === b` → `return a !== b` (and the other equality operators) */
const returnEquality: MutationRule = {
  ruleApplied: "RETURN_TAMPER",
  ruleId: "return-equality",
  grammars: JS_GRAMMARS,
  match(node, source) {
    const value = unwrap(returnedValue(node));
    if (!value) return [];
    return swapOperator(value, source, "RETURN_TAMPER", "return-equality",
      { "===": "!==", "!==": "===", "==": "!=", "!=": "==" });
  }
};

/** `return 0` → `return 1`, `return -1` → `return 0`: an integer constant shifted by one */
const returnInteger: MutationRule = {
  ruleApplied: "RETURN_TAMPER",
  ruleId: "return-integer",
  grammars: JS_GRAMMARS,
  match(node, source) {
    const value = returnedValue(node);
    if (!value) return [];
    if (isIntegerLiteral(value)) {
      const to = String(Number(value.text) + 1);
      return only(candidate(source, {
        ruleApplied: "RETURN_TAMPER", ruleId: "return-integer", target: value, replacement: to,
        expectedType: "number", description: `return ${value.text} → return ${to}`
      }));
    }
    if (value.type === "unary_expression" && operatorToken(value)?.type === "-") {
      const arg = value.childForFieldName("argument");
      if (!isIntegerLiteral(arg)) return [];
      const n = -Number(arg.text) + 1;
      const to = String(n);
      return only(candidate(source, {
        ruleApplied: "RETURN_TAMPER", ruleId: "return-integer", target: value, replacement: to,
        expectedType: n < 0 ? "unary_expression" : "number", description: `return ${value.text} → return ${to}`
      }));
    }
    return [];
  }
};

// ----------------------------------------------------------------------------
// D. LOOP_INIT_SHIFT
// ----------------------------------------------------------------------------

/** `for (let i = 0; ...)` → `for (let i = 1; ...)`: any integer start shifted by one */
const loopInitShift: MutationRule = {
  ruleApplied: "LOOP_INIT_SHIFT",
  ruleId: "loop-init-shift",
  grammars: JS_GRAMMARS,
  match(node, source) {
    if (node.type !== "for_statement") return [];
    const init = node.childForFieldName("initializer");
    if (!init) return [];
    const starts: SyntaxNode[] = [];
    const visit = (n: SyntaxNode) => {
      if (n.type === "variable_declarator") {
        const value = n.childForFieldName("value");
        if (isIntegerLiteral(value)) starts.push(value);
        return;
      }
      if (n.type === "assignment_expression") {
        const right = n.childForFieldName("right");
        if (isIntegerLiteral(right)) starts.push(right);
        return;
      }
      if (["lexical_declaration", "variable_declaration", "sequence_expression", "expression_statement"].includes(n.type)) {
        n.namedChildren.forEach(c => c && visit(c));
      }
    };
    visit(init);
    return starts.flatMap(value => only(candidate(source, {
      ruleApplied: "LOOP_INIT_SHIFT", ruleId: "loop-init-shift", target: value,
      replacement: String(Number(value.text) + 1), expectedType: "number",
      description: `loop start ${value.text} → ${Number(value.text) + 1}`
    })));
  }
};

// ----------------------------------------------------------------------------
// E. BOUNDARY_NEGATION
// ----------------------------------------------------------------------------

/** Expressions that can take a leading `!` without extra parentheses. */
const TIGHT = new Set([
  "identifier", "member_expression", "subscript_expression", "call_expression", "parenthesized_expression",
  "this", "unary_expression"
]);

function conditionOf(node: SyntaxNode): SyntaxNode | null {
  switch (node.type) {
    case "if_statement":
    case "while_statement":
    case "do_statement":
      return unwrapOnce(node.childForFieldName("condition"));
    case "ternary_expression":
      return node.childForFieldName("condition");
    default:
      return null;
  }
}

/** The expression inside a statement's own `( )` */
function unwrapOnce(node: SyntaxNode | null): SyntaxNode | null {
  if (node?.type !== "parenthesized_expression") return node;
  const inner = node.namedChildren.filter((c): c is SyntaxNode => !!c && c.type !== "comment");
  return inner.length === 1 ? inner[0] : null;
}

/** `if (x)` → `if (!x)`, `if (a < b)` → `if (!(a < b))`, `if (!x)` → `if (x)` */
const conditionNegation: MutationRule = {
  ruleApplied: "BOUNDARY_NEGATION",
  ruleId: "condition-negation",
  grammars: JS_GRAMMARS,
  match(node, source) {
    const cond = conditionOf(node);
    if (!cond || cond.type === "true" || cond.type === "false" || cond.type === "sequence_expression") return [];
    if (cond.type === "unary_expression" && operatorToken(cond)?.type === "!") {
      const arg = cond.childForFieldName("argument");
      if (!arg) return [];
      return only(candidate(source, {
        ruleApplied: "BOUNDARY_NEGATION", ruleId: "condition-negation", target: cond, replacement: arg.text,
        expectedType: arg.type, description: `${cond.text} → ${arg.text}`
      }));
    }
    const negated = TIGHT.has(cond.type) ? `!${cond.text}` : `!(${cond.text})`;
    return only(candidate(source, {
      ruleApplied: "BOUNDARY_NEGATION", ruleId: "condition-negation", target: cond, replacement: negated,
      expectedType: "unary_expression", description: `${cond.text} → ${negated}`
    }));
  }
};

// ----------------------------------------------------------------------------
// Registry
// ----------------------------------------------------------------------------

/** Rule categories, in the order candidates are interleaved. */
export const RULE_ORDER: readonly BugRuleType[] = [
  "OFF_BY_ONE", "OPERATOR_FLIP", "RETURN_TAMPER", "LOOP_INIT_SHIFT", "BOUNDARY_NEGATION"
];

export const RULES: readonly MutationRule[] = [
  relationalBoundary, plusOneDropped, lengthMinusOneDropped,
  logicalFlip, additiveFlip, minMaxFlip,
  returnBoolean, returnEquality, returnInteger,
  loopInitShift,
  conditionNegation
];

/** Every candidate in the tree, in source order within each category. */
export function findCandidates(source: ParsedSource, rules: readonly MutationRule[] = RULES): MutationCandidate[] {
  const applicable = rules.filter(r => r.grammars.includes(source.grammar));
  const found: MutationCandidate[] = [];
  const visit = (node: SyntaxNode) => {
    if (node.type === "comment" || isStringish(node) || node.type === "regex") return;
    for (const rule of applicable) found.push(...rule.match(node, source));
    for (const child of node.children) if (child) visit(child);
  };
  visit(source.root);
  return found;
}

/**
 * Order candidates so retries spread across categories: the first
 * OFF_BY_ONE, then the first OPERATOR_FLIP, ... then each category's second.
 * Duplicate edits are dropped. Deterministic for the same code.
 */
export function orderCandidates(candidates: MutationCandidate[]): MutationCandidate[] {
  const seen = new Set<string>();
  const byRule = RULE_ORDER.map(rule => candidates.filter(c => {
    if (c.ruleApplied !== rule) return false;
    const key = `${c.start}:${c.end}:${c.replacement}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }));
  const ordered: MutationCandidate[] = [];
  for (let i = 0; byRule.some(list => i < list.length); i++) {
    for (const list of byRule) if (i < list.length) ordered.push(list[i]);
  }
  return ordered;
}

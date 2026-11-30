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

// ============================================================================
// v2 rules (tier 2). They are tried only after every v1 candidate, so code
// that v1 could already bug gets exactly the same Bug Hunt as before. They
// map onto the existing BugRuleType values, so the contract is unchanged.
// ============================================================================

const V2 = 2 as const;

/** The value directly returned, if `node` is (inside parentheses) a return statement's value. */
function isReturnedValue(node: SyntaxNode): boolean {
  let up = node.parent;
  while (up && up.type === "parenthesized_expression") up = up.parent;
  return up?.type === "return_statement";
}

/** `a < b` ↔ `a > b`, `a <= b` ↔ `a >= b` (comparison direction reversed) */
const relationalFlip: MutationRule = {
  ruleApplied: "OPERATOR_FLIP",
  ruleId: "relational-flip",
  grammars: JS_GRAMMARS,
  tier: V2,
  match(node, source) {
    if (node.type !== "binary_expression") return [];
    const left = node.childForFieldName("left"), right = node.childForFieldName("right");
    if (!left || !right || left.text === right.text) return []; // a < a stays false either way
    return swapOperator(node, source, "OPERATOR_FLIP", "relational-flip", { "<": ">", ">": "<", "<=": ">=", ">=": "<=" });
  }
};

/** `a === b` ↔ `a !== b` (and `==` / `!=`) outside return statements, which return-equality covers */
const equalityFlip: MutationRule = {
  ruleApplied: "OPERATOR_FLIP",
  ruleId: "equality-flip",
  grammars: JS_GRAMMARS,
  tier: V2,
  match(node, source) {
    if (node.type !== "binary_expression" || isReturnedValue(node)) return [];
    return swapOperator(node, source, "OPERATOR_FLIP", "equality-flip", { "===": "!==", "!==": "===", "==": "!=", "!=": "==" });
  }
};

/** `let found = false` → `let found = true`, `f(true)` → `f(false)`: literals outside returns and bare conditions */
const booleanLiteral: MutationRule = {
  ruleApplied: "BOUNDARY_NEGATION",
  ruleId: "boolean-literal",
  grammars: JS_GRAMMARS,
  tier: V2,
  match(node, source) {
    if (node.type !== "true" && node.type !== "false") return [];
    if (isReturnedValue(node)) return []; // return-boolean
    if (node.parent?.type === "literal_type") return []; // a TypeScript type, not a value
    const holder = node.parent?.type === "parenthesized_expression" ? node.parent.parent : node.parent;
    if (holder && ["if_statement", "while_statement", "do_statement", "for_statement"].includes(holder.type)) return []; // while (true)
    const to = node.type === "true" ? "false" : "true";
    return only(candidate(source, {
      ruleApplied: "BOUNDARY_NEGATION", ruleId: "boolean-literal", target: node, replacement: to,
      expectedType: to, description: `${node.text} → ${to}`
    }));
  }
};

/** Operands of an `&&` / `||` chain, through parentheses. */
function logicalOperands(node: SyntaxNode | null): SyntaxNode[] {
  const inner = unwrap(node);
  if (!inner) return [];
  const op = inner.type === "binary_expression" ? operatorToken(inner)?.type : undefined;
  if (op === "&&" || op === "||") {
    return [...logicalOperands(inner.childForFieldName("left")), ...logicalOperands(inner.childForFieldName("right"))];
  }
  return node ? [node] : [];
}

/** `if (a && b > 0)` → `if (!a && b > 0)` / `if (a && !(b > 0))`: negate one part of a compound condition */
const nestedConditionNegation: MutationRule = {
  ruleApplied: "BOUNDARY_NEGATION",
  ruleId: "nested-condition-negation",
  grammars: JS_GRAMMARS,
  tier: V2,
  match(node, source) {
    const cond = conditionOf(node);
    const operands = logicalOperands(cond);
    if (operands.length < 2) return []; // a simple condition is condition-negation's job
    return operands.flatMap(part => {
      if (part.type === "true" || part.type === "false") return [];
      if (part.type === "unary_expression" && operatorToken(part)?.type === "!") {
        const arg = part.childForFieldName("argument");
        return arg ? only(candidate(source, {
          ruleApplied: "BOUNDARY_NEGATION", ruleId: "nested-condition-negation", target: part, replacement: arg.text,
          expectedType: arg.type, description: `${part.text} → ${arg.text}`
        })) : [];
      }
      const negated = TIGHT.has(part.type) ? `!${part.text}` : `!(${part.text})`;
      return only(candidate(source, {
        ruleApplied: "BOUNDARY_NEGATION", ruleId: "nested-condition-negation", target: part, replacement: negated,
        expectedType: "unary_expression", description: `${part.text} → ${negated}`
      }));
    });
  }
};

const FUNCTION_TYPES = new Set([
  "function_declaration", "function_expression", "arrow_function", "method_definition",
  "generator_function_declaration", "generator_function"
]);
/** Nodes that start a new block scope for let/const */
const SCOPE_TYPES = new Set(["statement_block", "for_statement", "for_in_statement", "switch_body", "class_body"]);

function contains(outer: SyntaxNode, inner: SyntaxNode): boolean {
  return outer.startIndex <= inner.startIndex && inner.endIndex <= outer.endIndex;
}

/** A name in scope, with what's known statically about its value. */
interface ScopedName {
  name: string;
  /** TypeScript annotation without the colon, e.g. "number[]"; null if none */
  annotation: string | null;
  /** Initializer or default value, if any */
  value: SyntaxNode | null;
}

/** Values that make a variable a function or class, never a plausible return value swap. */
const CALLABLE_VALUES = new Set([
  "arrow_function", "function_expression", "function", "generator_function", "class", "class_expression"
]);

/** Declarations that bind a name to a function or class. */
const CALLABLE_DECLARATIONS = new Set([
  "function_declaration", "generator_function_declaration", "class_declaration", "abstract_class_declaration"
]);

/**
 * The expression under parentheses and TypeScript-only wrappers:
 * `((x))`, `x as T`, `x satisfies T`, `x!`, `<T>x`.
 */
function stripWrappers(node: SyntaxNode | null): SyntaxNode | null {
  let current = node;
  for (let guard = 0; current && guard < 50; guard++) {
    const named = current.namedChildren.filter((c): c is SyntaxNode => !!c && c.type !== "comment");
    if (current.type === "parenthesized_expression" || current.type === "as_expression"
      || current.type === "satisfies_expression" || current.type === "non_null_expression") {
      current = named[0] ?? null;
    } else if (current.type === "type_assertion") {
      current = named[named.length - 1] ?? null;
    } else {
      break;
    }
  }
  return current;
}

/** Names bound by function or class declarations anywhere in the file (nested or not). */
function declaredCallables(root: SyntaxNode): Set<string> {
  const names = new Set<string>();
  const visit = (n: SyntaxNode) => {
    if (CALLABLE_DECLARATIONS.has(n.type)) {
      const name = n.childForFieldName("name");
      if (name) names.add(name.text);
    }
    n.children.forEach(c => c && visit(c));
  };
  visit(root);
  return names;
}

/**
 * Local names known to hold a function or class: initialised with one
 * (through parentheses or TypeScript wrappers), or with another name known
 * to hold one (`const h = helper`, followed through chains of aliases).
 * Declared functions and classes count unless a local variable shadows them.
 */
function callableNames(scope: ScopedName[], declared: Set<string>): Set<string> {
  const local = new Map(scope.map(s => [s.name, s]));
  const callable = new Set([...declared].filter(name => !local.has(name)));
  for (let changed = true; changed;) {
    changed = false;
    for (const s of scope) {
      if (callable.has(s.name)) continue;
      const v = stripWrappers(s.value);
      if (v && (CALLABLE_VALUES.has(v.type) || (v.type === "identifier" && callable.has(v.text)))) {
        callable.add(s.name);
        changed = true;
      }
    }
  }
  return callable;
}

function rootOf(node: SyntaxNode): SyntaxNode {
  let n = node;
  while (n.parent) n = n.parent;
  return n;
}

/** The kind of value an initializer obviously produces, or null if it isn't obvious. */
function valueKind(node: SyntaxNode | null): string | null {
  const inner = stripWrappers(node);
  if (!inner) return null;
  switch (inner.type) {
    case "number": return "number";
    case "string": case "template_string": return "string";
    case "true": case "false": return "boolean";
    case "array": return "array";
    case "object": return "object";
    case "null": return "null";
    case "unary_expression": {
      const op = operatorToken(inner)?.type;
      return op === "-" || op === "+" ? "number" : op === "!" ? "boolean" : null;
    }
    default: return null;
  }
}

function annotationText(node: SyntaxNode | null): string | null {
  if (!node) return null;
  const text = node.text.replace(/^\s*:\s*/, "").replace(/\s+/g, " ").trim();
  return text || null;
}

function enclosingFunction(at: SyntaxNode): SyntaxNode | null {
  let fn = at.parent;
  while (fn && !FUNCTION_TYPES.has(fn.type)) fn = fn.parent;
  return fn;
}

/**
 * Names declared in the function around `at` that are in scope there and
 * declared before it: parameters, and let/const/var declarators whose
 * enclosing block contains `at`. Nested functions are skipped. Destructured
 * names are skipped (their values aren't known).
 */
function namesInScope(at: SyntaxNode): ScopedName[] {
  const fn = enclosingFunction(at);
  if (!fn) return [];
  const names: ScopedName[] = [];
  const params = fn.childForFieldName("parameters") ?? fn.childForFieldName("parameter");
  const collectParams = (n: SyntaxNode) => {
    if (n.type === "identifier") { names.push({ name: n.text, annotation: null, value: null }); return; }
    if (n.type === "required_parameter" || n.type === "optional_parameter") { // TypeScript
      const pattern = n.childForFieldName("pattern");
      if (pattern?.type === "identifier") {
        names.push({ name: pattern.text, annotation: annotationText(n.childForFieldName("type")), value: n.childForFieldName("value") });
      }
      return;
    }
    if (n.type === "assignment_pattern") { // JavaScript default parameter
      const left = n.childForFieldName("left");
      if (left?.type === "identifier") names.push({ name: left.text, annotation: null, value: n.childForFieldName("right") });
      return;
    }
    if (n.type === "formal_parameters") n.namedChildren.forEach(c => c && collectParams(c));
  };
  if (params) collectParams(params);
  const visit = (n: SyntaxNode) => {
    if (n !== fn && FUNCTION_TYPES.has(n.type)) return;
    if (n.startIndex >= at.startIndex) return;
    if (n.type === "variable_declarator") {
      const name = n.childForFieldName("name");
      let scope = n.parent;
      while (scope && !SCOPE_TYPES.has(scope.type) && scope !== fn) scope = scope.parent;
      if (name?.type === "identifier" && scope && contains(scope, at)) {
        names.push({ name: name.text, annotation: annotationText(n.childForFieldName("type")), value: n.childForFieldName("value") });
      }
    }
    n.children.forEach(c => c && visit(c));
  };
  const body = fn.childForFieldName("body");
  if (body) visit(body);
  // A later declaration of the same name (shadowing) wins
  const byName = new Map<string, ScopedName>();
  for (const entry of names) { byName.delete(entry.name); byName.set(entry.name, entry); }
  return [...byName.values()];
}

/**
 * `return best` → `return current`: return a different variable that is in
 * scope (at most the two nearest). Never a function or class, and in
 * TypeScript never one whose declared type differs from the returned
 * variable's or the function's declared return type.
 */
const returnWrongVariable: MutationRule = {
  ruleApplied: "RETURN_TAMPER",
  ruleId: "return-wrong-variable",
  grammars: JS_GRAMMARS,
  tier: V2,
  match(node, source) {
    const value = returnedValue(node);
    if (value?.type !== "identifier") return [];
    const scope = namesInScope(node);
    const returned = scope.find(s => s.name === value.text);
    // Module-level, global (undefined, NaN, ...) or captured from an outer
    // function: its value and type aren't known, so don't guess a swap
    if (!returned) return [];
    const callable = callableNames(scope, declaredCallables(rootOf(node)));
    if (callable.has(value.text)) return []; // returning a function or class on purpose
    const fn = enclosingFunction(node);
    const expectedType = returned?.annotation ?? annotationText(fn?.childForFieldName("return_type") ?? null);
    const expectedKind = valueKind(returned?.value ?? null);
    const others = scope
      .filter(s => s.name !== value.text)
      .filter(s => !callable.has(s.name))
      .filter(s => !(s.annotation && expectedType && s.annotation !== expectedType))
      .filter(s => { const kind = valueKind(s.value); return !(kind && expectedKind && kind !== expectedKind); })
      .slice(-2).reverse(); // nearest first
    return others.flatMap(s => only(candidate(source, {
      ruleApplied: "RETURN_TAMPER", ruleId: "return-wrong-variable", target: value, replacement: s.name,
      expectedType: "identifier", description: `return ${value.text} → return ${s.name}`
    })));
  }
};

/** The for loop's condition expression (TypeScript's older grammar wraps it in an expression_statement). */
function loopCondition(node: SyntaxNode): SyntaxNode | null {
  const cond = node.childForFieldName("condition");
  if (cond?.type === "expression_statement") return cond.namedChildren.find(Boolean) ?? null;
  return cond;
}

/** The for loop's counter: the name its initializer declares or assigns, else the one its update changes. */
function loopVariable(node: SyntaxNode): string | null {
  const init = node.childForFieldName("initializer");
  const fromInit = (n: SyntaxNode | null): string | null => {
    if (!n) return null;
    if (n.type === "variable_declarator") {
      const name = n.childForFieldName("name");
      return name?.type === "identifier" ? name.text : null;
    }
    if (n.type === "assignment_expression") {
      const left = n.childForFieldName("left");
      return left?.type === "identifier" ? left.text : null;
    }
    if (["lexical_declaration", "variable_declaration", "expression_statement"].includes(n.type)) {
      for (const c of n.namedChildren) { const found = fromInit(c); if (found) return found; }
    }
    return null;
  };
  const named = fromInit(init);
  if (named) return named;
  const update = node.childForFieldName("increment");
  const target = update?.type === "update_expression" ? update.childForFieldName("argument")
    : update?.type === "augmented_assignment_expression" ? update.childForFieldName("left") : null;
  return target?.type === "identifier" ? target.text : null;
}

/** Bounds that can take ` - 1` / ` + 1` without parentheses. */
const SIMPLE_BOUNDS = new Set(["identifier", "member_expression", "subscript_expression", "call_expression"]);

/**
 * Make a for loop stop one step early, whichever side the counter is on:
 *   i < n   → i < n - 1        n > i   → n - 1 > i       (counting up)
 *   i >= 0  → i >= 1           0 <= i  → 1 <= i          (counting down)
 * Only the bound changes; the counter, step and comparison stay the same.
 * Literal upper bounds (i < 10) are left alone.
 */
const loopBoundShift: MutationRule = {
  ruleApplied: "OFF_BY_ONE",
  ruleId: "loop-bound-shift",
  grammars: JS_GRAMMARS,
  tier: V2,
  match(node, source) {
    if (node.type !== "for_statement") return [];
    const cond = loopCondition(node);
    if (cond?.type !== "binary_expression") return [];
    const op = operatorToken(cond)?.type;
    const left = cond.childForFieldName("left"), right = cond.childForFieldName("right");
    const counter = loopVariable(node);
    if (!left || !right || !counter || !["<", "<=", ">", ">="].includes(op ?? "")) return [];

    let bound: SyntaxNode, countingUp: boolean;
    if (left.type === "identifier" && left.text === counter) {
      bound = right; countingUp = op === "<" || op === "<=";   // i < n, i >= 0
    } else if (right.type === "identifier" && right.text === counter) {
      bound = left; countingUp = op === ">" || op === ">=";    // n > i, 0 <= i
    } else {
      return []; // the counter isn't a bare side of the comparison
    }
    if (bound.type === "identifier" && bound.text === counter) return [];

    if (countingUp) {
      if (!SIMPLE_BOUNDS.has(bound.type)) return []; // includes literal upper bounds
      const to = `${bound.text} - 1`;
      return only(candidate(source, {
        ruleApplied: "OFF_BY_ONE", ruleId: "loop-bound-shift", target: bound, replacement: to,
        expectedType: "binary_expression", description: `loop bound ${bound.text} → ${to}`
      }));
    }
    if (isIntegerLiteral(bound)) {
      const to = String(Number(bound.text) + 1);
      return only(candidate(source, {
        ruleApplied: "OFF_BY_ONE", ruleId: "loop-bound-shift", target: bound, replacement: to,
        expectedType: "number", description: `loop bound ${bound.text} → ${to}`
      }));
    }
    if (SIMPLE_BOUNDS.has(bound.type)) {
      const to = `${bound.text} + 1`;
      return only(candidate(source, {
        ruleApplied: "OFF_BY_ONE", ruleId: "loop-bound-shift", target: bound, replacement: to,
        expectedType: "binary_expression", description: `loop bound ${bound.text} → ${to}`
      }));
    }
    return [];
  }
};

// ----------------------------------------------------------------------------
// Registry
// ----------------------------------------------------------------------------

/** Rule categories, in the order candidates are interleaved. */
export const RULE_ORDER: readonly BugRuleType[] = [
  "OFF_BY_ONE", "OPERATOR_FLIP", "RETURN_TAMPER", "LOOP_INIT_SHIFT", "BOUNDARY_NEGATION"
];

/** The v1 rules, unchanged. */
export const V1_RULES: readonly MutationRule[] = [
  relationalBoundary, plusOneDropped, lengthMinusOneDropped,
  logicalFlip, additiveFlip, minMaxFlip,
  returnBoolean, returnEquality, returnInteger,
  loopInitShift,
  conditionNegation
];

export const V2_RULES: readonly MutationRule[] = [
  loopBoundShift,
  relationalFlip, equalityFlip,
  returnWrongVariable,
  booleanLiteral, nestedConditionNegation
];

export const RULES: readonly MutationRule[] = [...V1_RULES, ...V2_RULES];

/** Every candidate in the tree, in source order within each category. */
export function findCandidates(source: ParsedSource, rules: readonly MutationRule[] = RULES): MutationCandidate[] {
  const applicable = rules.filter(r => r.grammars.includes(source.grammar));
  const found: MutationCandidate[] = [];
  const visit = (node: SyntaxNode) => {
    if (node.type === "comment" || isStringish(node) || node.type === "regex") return;
    for (const rule of applicable) {
      for (const c of rule.match(node, source)) found.push({ ...c, tier: c.tier ?? rule.tier ?? 1 });
    }
    for (const child of node.children) if (child) visit(child);
  };
  visit(source.root);
  return found;
}

/**
 * Order candidates so retries spread across categories: the first
 * OFF_BY_ONE, then the first OPERATOR_FLIP, ... then each category's second.
 * All tier 1 (v1) candidates come before any tier 2 one. Duplicate edits
 * are dropped (the earlier tier keeps them). Deterministic for the same code.
 */
export function orderCandidates(candidates: MutationCandidate[]): MutationCandidate[] {
  const seen = new Set<string>();
  const ordered: MutationCandidate[] = [];
  for (const tier of [1, 2]) {
    const inTier = candidates.filter(c => (c.tier ?? 1) === tier);
    const byRule = RULE_ORDER.map(rule => inTier.filter(c => {
      if (c.ruleApplied !== rule) return false;
      const key = `${c.start}:${c.end}:${c.replacement}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }));
    for (let i = 0; byRule.some(list => i < list.length); i++) {
      for (const list of byRule) if (i < list.length) ordered.push(list[i]);
    }
  }
  return ordered;
}

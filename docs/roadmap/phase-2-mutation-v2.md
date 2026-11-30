# Phase 2: Bug Hunt mutation engine v2

v2 extends the v1 Tree-sitter engine in `src/person2/`. Nothing was rewritten.

## New operators (tier 2)

| Rule id | Category (`BugRuleType`) | Edit | Skipped when |
|---|---|---|---|
| `relational-flip` | `OPERATOR_FLIP` | `<`↔`>`, `<=`↔`>=` | both sides are identical (`a < a`); TypeScript generics are never comparisons |
| `equality-flip` | `OPERATOR_FLIP` | `===`↔`!==`, `==`↔`!=` | the comparison is the returned value (v1's `return-equality` covers that) |
| `boolean-literal` | `BOUNDARY_NEGATION` | `true`↔`false` | it's a returned value, a bare loop or `if` condition (`while (true)`), or a TypeScript literal type |
| `nested-condition-negation` | `BOUNDARY_NEGATION` | negates one operand of an `&&`/`\|\|` condition: `if (a && b > 0)` → `if (a && !(b > 0))` | the condition isn't compound (v1's `condition-negation` covers it) |
| `return-wrong-variable` | `RETURN_TAMPER` | `return best` → `return current` (at most the 2 nearest other names) | see the list below |
| `loop-bound-shift` | `OFF_BY_ONE` | only the bound changes, so the loop stops one step early: `i < n` → `i < n - 1`, `n > i` → `n - 1 > i`, `i >= 0` → `i >= 1`, `0 <= i` → `1 <= i`, `i > lo` → `i > lo + 1` | it's a `while` loop, the condition is empty or doesn't compare the loop counter directly, or the upper bound is a literal |

`return-wrong-variable` skips a candidate name when it is:
- out of scope at the return, declared later, or inside a nested function
- a destructured name
- known to hold a function or class. That covers being initialised with one, even inside parentheses or TypeScript `as`, `satisfies`, `!` or `<T>` wrappers, and aliasing a declared function or class (`const h = helper`, through chains of aliases)
- (the whole rule is skipped when the returned name is itself such a function or class)

Function and class declarations are never candidates themselves.

The whole rule is also skipped when the returned name doesn't resolve to a local parameter or variable. That covers module-level constants and functions, globals such as `undefined` and `NaN`, and variables captured from an outer function: their value and type aren't known, so no swap is guessed.

`applyCandidate()` refuses any candidate whose edit falls outside its declared anchor. This guarantees that `originalExpression` and `mutatedExpression` are exactly the edited expression, and that the re-parse check tests the right span. Tree-sitter reports UTF-8 byte offsets, which the parser maps to JavaScript string indexes. A test covers non-ASCII text, including emoji, before an edit.

The remaining skip conditions are:
- in TypeScript, declared with a type that differs from the returned variable's type, or from the function's return type
- in JavaScript, initialised with an obviously different kind of value (number, string, boolean, array, object or null)

Together with v1, the engine now covers:
- logical operator changes
- every comparison operator
- boolean literal inversion
- condition and nested-condition negation
- wrong-variable and wrong-literal returns
- loop initialisation and termination

The categories stay the five `BugRuleType` values, so `contracts.ts` and the frontend are unchanged.

## Tiering keeps v1 behaviour

`MutationRule.tier` is new and defaults to 1. `orderCandidates` tries **every tier 1 (v1) candidate before any tier 2 candidate**, so code that v1 could already bug gets exactly the same Bug Hunt as before. The v2 rules only widen the search before the engine falls back.

One existing test was adjusted, with its assertions kept. "Falls back when every mutant passes" used `isPositive(n) { return n > 0 }`. v2 now really finds a bug there (`n < 0` fails `isPositive(5)`), so that test now passes `{ rules: V1_RULES }`. A new test shows the v2 result, with the v1 survivor first.

## Evidence

`tests/person2/execution-v2.test.ts` really executes each of the six rules through the production verifier path, in Node, not Piston. For each one:
1. the original passes every supplied test
2. the engine accepts a mutant from that rule only
3. re-running the handed-out code independently reproduces the failing case
4. restoring the original line passes again

## The attempt limit

v2 candidates are reached within the default 6 runs only if fewer than 6 v1 candidates are run first. With 6 or more v1 candidates that all survive, the engine falls back safely (Boss Round) without trying v2. Both cases are tested deterministically. The limit was not raised.

## Unchanged guarantees

- Every edit is an AST node replacement on one line, never inside comments, strings or regexes.
- Every candidate is re-parsed. A node of the expected type must span the edited expression, which rejects edits that would regroup operators.
- The original code must pass the supplied tests first.
- A mutant is accepted only if real execution shows a wrong answer or a runtime error on a **supplied** test case. The engine rejects:
  - survivors
  - compile errors
  - timeouts
  - output limits
  - unverifiable runs
  - unattributable failures

  It stops on infrastructure errors.

## Metadata

Each `CandidateAttempt` in `generateBugWithReport()` now records:
- the rule id and category
- the 1-indexed line and column
- the original and mutated line
- the original and mutated **expression**
- the outcome and the execution report

The failing test always comes from the cases given to the engine. With `publicCases(suite)`, that means a public case, so no hidden data can leak.

## Equivalent mutants

Static filters catch a few obvious cases, such as `a < a` and literal loop conditions. Everything else is decided by execution: a mutant that passes every test is rejected as a survivor. That rejects real equivalents, plus mutants the tests just don't catch. Fully detecting equivalence is undecidable.

## Not done

- **Difficulty classification is deliberately absent.** A label would have to be grounded in measured data, such as solve rates per rule from Phase 4. Until then, any label would be arbitrary.
- **Python mutations** wait for the hosted Python runner (Phase 3b). They would then need the `tree-sitter-python` grammar and their own rule adapters and tests.

# Phase 1: reliable submission and test verification

## What exists now

`src/verification/suite.ts` contains:

- **`SuiteCase`**: `id`, `kind` (`example | edge | boundary | regression | hidden`), `visibility` (`public | hidden`), `args` (one JSON value per parameter, like LeetCode's `caseArgs`), `expectedOutput` and `note`.
- **`TestSuite`**: a problem id, the input constraints the cases were written for, and the cases.
- **`validateSuite`** rejects:
  - duplicate ids
  - a `hidden` kind without hidden visibility, or the reverse
  - non-JSON arguments
  - missing expected outputs
  - a suite with no examples
- **`publicCases`** returns the only cases the browser may see.
- **`verifySuite(suite, run, { publicKinds, includeHidden, trustedRunner })`** runs public cases first, then hidden cases in a **separate** execution. It returns a `SuiteVerdict` with:
  - **status:**
    - `ACCEPTED`, `PASSED_LOCAL`, `PASSED_PARTIAL`
    - `FAILED_HIDDEN`
    - `WRONG_ANSWER`, `RUNTIME_ERROR`, `TIMEOUT`, `OUTPUT_LIMIT`, `COMPILE_ERROR`, `UNVERIFIABLE`, `INFRASTRUCTURE_ERROR`. These failure statuses are only ever about **public** cases or the whole program.
  - **scope:** `EXAMPLES_ONLY | PUBLIC_SUITE | FULL_SUITE`
  - **trust:** `LOCAL_UNTRUSTED | DECLARED_TRUSTED`
  - **public counts by kind**
  - **hidden summary:** `hidden: { allPassed: boolean | null }`
  - **first failing case:** the public case, or the bare marker `{ visibility: "hidden" }`
- **`scopeLabel`** turns a verdict into one honest sentence for the UI.

### This isn't a security boundary

`verifySuite` runs wherever it's called, including in a learner's browser, where every input and result can be changed. **Every verdict produced in the browser today is local and untrusted.**

### The acceptance rule

| Status | Meaning |
|---|---|
| `PASSED_PARTIAL` | Every case that ran passed, but hidden cases didn't run |
| `PASSED_LOCAL` | The full suite, hidden cases included, passed in a **local, untrusted** check. It isn't acceptance |
| `ACCEPTED` | The full suite passed **and** the caller set `trustedRunner: true` |

**`trustedRunner` is a display gate, not authentication.** It only lets a caller *declare* that it's the trusted server, so the result may be labelled `ACCEPTED`. Anyone can set it, and nothing should treat a verdict as trustworthy because of it. A security test checks that browser code in `src/` never sets it. Real trust needs the Phase 3 server and an authenticated, server-issued verdict.

A suite with no hidden cases can never be `ACCEPTED`.

### Redaction of hidden results

Every hidden failure looks the same. A wrong answer, a crash, a timeout or an output limit all give `FAILED_HIDDEN`, with:
- `failing: { visibility: "hidden" }`
- `hidden: { allPassed: false }`
- `message: null`

The verdict never contains any of the following about hidden cases:
- ids
- counts
- partial pass totals
- inputs or expected outputs
- the learner's output
- the failure category
- error messages

The learner's code reads hidden inputs on stdin, so anything it prints or throws could contain them. The tests check this with a solution that echoes its input in an exception, and with one that hangs only on hidden inputs.

### Where hidden fixtures live

- **Real hidden fixtures** are stored **outside the repository**. The future server loads them from the server-only variable `PROVECODE_HIDDEN_DIR` (see `server/fixtures/README.md`). The repository is public, and `.gitignore` ignores everything in `server/fixtures/` except that README.
- **Tests** use `tests/fixtures/prob-001.hidden.synthetic.json`. It's public, not secret, and must never be used as real hidden tests.
- **The original demo hidden cases** have been shown publicly, so they're treated as public.
- **The dev server** refuses this project's `server/` directory through `server.fs.deny` in `vite.config.ts`, which keeps Vite's defaults.
- **`tests/security/hidden-fixtures.test.ts`** checks:
  - `src/`, `api/`, `public/`, `index.html` and `vite.config.ts` for fixture references and fixture values
  - a real Vite dev server, which must refuse `server/`, with a control file that it must serve
  - git ignore rules
  - `dist/`, if it's been built
- **`npm run check:leaks`** scans `dist/` after a build. It isn't part of `npm run build` yet.

### UI labelling

`runVerdictLabel()` (`src/runner/resultView.ts`) is the one source of wording for the result panel, the submission history and screen-reader announcements. It gives "Accepted (visible tests only)" for examples, or "Accepted (public tests only)" for the public suite, and a note says hidden tests weren't run. `renderRunResult`'s `scope` only accepts `EXAMPLES_ONLY | PUBLIC_SUITE` (`LocalRunScope`), and treats anything else, including a forged `FULL_SUITE`, as `EXAMPLES_ONLY`. A browser-side result can never be labelled plain "Accepted". Plain "Accepted" is reserved for a server verdict (Phase 3).

## Demo problem suite

`src/verification/suites/findMax.ts` covers the demo problem. Its constraints are 1 ≤ n ≤ 10⁵ and 32-bit integers. An empty array isn't valid, so it isn't tested.

| Kind | Cases |
|---|---|
| example | the 3 original examples, which a test checks against `DEMO_PROBLEM` |
| edge | all equal, max first, all negative, max is zero |
| boundary | 32-bit extremes, 10,000 elements with the max last, 10,000 with the max first |
| regression | `[1, 2, 9]`: a loop that stops before the last element passes every example |
| hidden | none in the repository. Tests use 5 **synthetic** cases (`tests/fixtures/prob-001.hidden.synthetic.json`). Real ones must be written fresh and stored privately |

Every expected output was worked out by hand from the definition (the largest element). None came from running a solution.

## Test-suite expansion strategy for other problems

Generating tests automatically isn't safe without a trusted reference solution, because an invalid input or a wrong expected output would mark correct code as wrong. For each problem:

1. Write down its constraints from the statement.
2. Add edge and boundary inputs *within* those constraints:
   - the minimum size
   - the maximum size (generated deterministically, with an expected output known by construction)
   - duplicates
   - negatives and zero, where allowed
   - the answer at the first, last and only position
   - empty input, only if the statement allows it
3. Get expected outputs from either a hand derivation or a **reviewed reference solution** run on the trusted server. Record which one in `note`.
4. Every wrong solution found to pass the examples becomes a `regression` case.
5. Keep hidden cases different from the public ones, and keep them out of `src/`.

LeetCode problems have no reference solutions in this repository. Until someone authors suites for them, they stay at `EXAMPLES_ONLY`, and the UI says so.

## Mutation verification

The Bug Hunt engine still runs the original code first and needs it to pass. When it's given `publicCases(suite)`:

- the original must pass the whole public suite
- a mutant is only accepted with a failing **public** case, so a Bug Hunt never shows hidden data

A test shows that code passing all examples but failing the public suite gets `BASELINE_FAILED` and no Bug Hunt.

## Not done yet (blocked on Phase 3)

- **Submit runs the public suite, but only in the browser.** `submissionCases()` (`src/verification/registry.ts`) gives Submit the demo problem's public suite. The suite runs examples, then edge, regression and boundary cases, so small failing cases are shown first. LeetCode problems get their examples. This is still a local, untrusted check, labelled "Accepted (public tests only)" or "(visible tests only)". The 10,000-element cases make a demo Submit slightly slower. Hint requests clip long inputs to 400 characters.
- **Hidden cases can't run for real learners** until the trusted execution service exists ([phase-3-platform.md](phase-3-platform.md)). The server would:
  1. call `verifySuite(withHiddenCases(suite, loadHidden(id)), runOnSandbox, { includeHidden: true, trustedRunner: true })` inside its own process
  2. sign the result, or store it as authoritative
  3. return only the verdict

  The browser's own verdicts stay `LOCAL_UNTRUSTED`.
- **Old submission records aren't relabelled.** New ones are stored with the qualified label. Entries saved before this change still say `Accepted`.

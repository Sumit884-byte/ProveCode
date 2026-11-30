# ProveCode roadmap: status and plan

This file is the single place to see what's done, what's partial, and what's blocked. Each phase has its own document:

- [Phase 1: reliable submission and test verification](phase-1-verification.md)
- [Phase 2: Bug Hunt mutation engine v2](phase-2-mutation-v2.md)
- [Phase 3: server-side execution, Python, progress sync](phase-3-platform.md)
- [Phase 4: learning effectiveness study](phase-4-study.md)

## Repository state

Read from the GitHub API and confirmed by the team's sync. Check the local working tree with `git status`.

| Item | Value |
|---|---|
| Person 2 v1 (`4d4b20f`, "Implement verified AST-based Bug Hunt engine") | **Merged into `main`** |
| Current `main` baseline | `545e253` ("docs: record the simulated experiment run"). It includes v1 and the team's Flagsmith A/B experiment |
| Phase 1–2 roadmap work (this document's "Done" rows) | **Implemented locally on `person2-bug-hunt-implementation`, synced with `545e253`, not yet committed** |
| Phase 3 | **Not implemented.** Architecture and roadmap only |
| Phase 4 | **A proposed evaluation plan.** No learning study has been run |

### The Flagsmith experiment isn't a learning study

`main` includes the team's `bug_hunt_failing_case` A/B experiment, which shows or hides the failing test in the Bug Hunt. It also has a recorded run of **simulated** traffic (`npm run experiment:simulate`, documented in the top-level README):
- In that run, the success rates were **chosen by whoever ran the script**.
- So the run only shows that the experiment works from start to finish.
- It says nothing about whether ProveCode or the failing-test hint helps learners. It must not be cited as evidence of learning.

Phase 4 ([phase-4-study.md](phase-4-study.md)) is a separate, proposed study design. It measures debugging accuracy on unfamiliar code, before and after, with a comparison group. The A/B experiment's real-traffic metric (`bug_hunt_proven`) is an engagement/outcome signal for one UI variant. It isn't one of Phase 4's learning measures.

## Architecture today

| Area | Where | Notes |
|---|---|---|
| Frontend | `src/main.ts`, `src/workspace/*`, `src/catalog/*` | Vite + Monaco, no framework |
| Shared contracts | `src/contracts.ts` | Unchanged by this work |
| Code execution, local | `src/runner/run.ts` → `/api/run` → Vite proxy → Piston (Docker) | The **browser** sends code and test cases to Piston, and judges the output itself |
| Code execution, hosted | `src/runner/browserRunner.ts` (`VITE_RUNNER=browser`) | Runs in a sandboxed iframe and worker in the learner's browser, so its results can be faked |
| Server code | `api/leetcode.ts` (Vercel function) | Only a LeetCode GraphQL proxy. There's no execution or storage endpoint |
| Bug Hunt engine | `src/person2/*` | Tree-sitter AST mutations, verified by `runTests()` |
| AI | `src/ai/*`, `src/firebase/app.ts` | Firebase AI Logic (Gemini) and App Check. **No Firestore and no Firebase Auth** |
| Auth | `src/auth/clerk.ts` | Optional Clerk sign-in, client only. Its user ID is also the Flagsmith identity |
| Learner data | `src/learner/*` | `localStorage` only: progress, drafts, submissions, attempts |
| Flags | `src/flags/*` (Flagsmith) | `code_runner`, `verify_mutations`, `runnable_languages`, ... |

## Security gaps that drive the plan

1. **There's no trusted judge.** Locally the browser judges Piston's output. On the hosted site the browser runs and judges the code. Any "accepted" result can therefore be forged by the learner. This is why Phase 1 can't certify full acceptance in the browser.
2. **Hidden tests have nowhere to live.** Anything the browser can fetch, the learner can read.
3. **Progress is per browser.** Clerk sign-in doesn't sync anything, and there's no database.
4. **Clerk and Firebase aren't linked.** Firestore security rules need a Firebase identity. Options include custom tokens minted from Clerk sessions, or using Firebase Auth.

## Dependency graph

```
P1a suite model, scope labels, redaction  ──┐
P2a v2 mutation rules (tiered)              │  (implemented locally; P1a not yet integrated into Submit)
                                            ▼
P3a trusted execution service ──────► P1b hidden tests judged server-side
   (needs: hosting decision)          P1c authoritative verdicts persisted
        │                             P2b mutation verification server-side
        ├──► P3b Python hosted ──► P2c Python mutation rules (tree-sitter-python)
        │
P3c identity link (Clerk ↔ Firebase) ──► P3d Firestore progress sync ──► P4b study data storage
P4a event schema + consent design (done as docs) ──────────────────────► P4c consent UI + collection
```

## Decisions the team must make before production work

| Decision | Needed for | Options |
|---|---|---|
| Where the execution service runs | P3a, P1b, P2b | Self-hosted Piston on a VM or Cloud Run with gVisor, or a managed judge such as Judge0. Vercel functions can't run arbitrary code safely |
| How users are identified server-side | P3a, P3c | Verify Clerk session JWTs on the server, then Firebase custom tokens for Firestore |
| Database | P1c, P3d, P4 | Firestore (already a Firebase project) or Postgres |
| Who owns the problem suites | P1 | Hidden tests need a reviewed source of truth and an author for each problem |
| Research ethics | P4 | IRB or ethics-board review before any learner study, and a data controller and retention period |

## Status

| Work | Status | Evidence |
|---|---|---|
| P1a suite model, scope, redaction, demo suite | **Implemented.** `verifySuite`/redaction are tested but only usable by a future server | `src/verification/suite.ts`, `tests/verification/suite.test.ts` |
| P1 Submit integration (public suite) | **Integrated (local, untrusted).** Submit runs the problem's public suite where one is authored (the demo: examples, edge, regression, boundary), else its examples. The Bug Hunt baseline, mutants and fix check use the same cases. The result panel, submission history and announcements all use `runVerdictLabel`, which never says plain "Accepted" ("Accepted (public tests only)" / "(visible tests only)"). `renderRunResult` can't take `FULL_SUITE`. This touched shared files `src/main.ts`, `src/runner/resultView.ts` and `src/workspace/testcases.ts` (wording), which need Person 1's review | `src/verification/registry.ts`, `tests/verification/submission.test.ts` |
| P1b hidden tests judged on a trusted server | **Blocked** on P3a | `verifySuite({ includeHidden, trustedRunner })` is ready to be called server-side. `trustedRunner` is a display gate, not authentication |
| P1 hidden-fixture hardening | **Done (local guards)** | Fixtures outside the repo, `.gitignore`, `server.fs.deny`, opaque `FAILED_HIDDEN`, `tests/security/hidden-fixtures.test.ts`, `npm run check:leaks` |
| P2a v2 rules (6 new operators, tiered after v1) | **Done, live in the Bug Hunt engine**. Every rule is shown failing a supplied test when really executed | `src/person2/rules.ts`, `tests/person2/rules-v2.test.ts`, `tests/person2/execution-v2.test.ts`, `tests/person2/execution.test.ts` |
| P2 known limit: v2 reach | v2 candidates are tried only after every v1 candidate. With 6 or more v1 candidates that all survive, the default 6 runs are used up, and the engine falls back (Boss Round) without trying v2. This is deliberate and tested. The limit wasn't raised | `tests/person2/execution-v2.test.ts` |
| P2 difficulty classification | **Not started on purpose.** It needs learner data (P4) to ground it | |
| P3a execution service | **Designed, not built** | [phase-3-platform.md](phase-3-platform.md) |
| P3b Python hosted / P2c Python mutations | **Not started** | Depends on P3a |
| P3c/d progress sync | **Schema and migration plan designed, not built** | [phase-3-platform.md](phase-3-platform.md) |
| P4 study | **Proposed plan only.** The protocol, event schema and consent are designed. No study has been run, and no study data collected. The team's simulated Flagsmith run isn't study data | [phase-4-study.md](phase-4-study.md) |

## How to verify this work

```
npm.cmd install
npx.cmd vitest run
npx.cmd tsc --noEmit
npm.cmd run build
```

The automated tests really execute code with the project's harness, in Node child processes. They don't use Piston. Piston itself is only exercised by running the app with `npm run backend`.

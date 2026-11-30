# Phase 3: server-side execution, Python, progress sync

**Status: designed, not built.** This document describes the target and the steps to get there. None of the services below exist yet.

## A. Trusted execution service

### Why it's needed

Today the browser either judges Piston's output (locally) or runs the code itself (hosted, `VITE_RUNNER=browser`). Either way the learner controls the result, so it can't certify anything, and hidden tests can't be used.

### Target design

```
Browser ──POST /api/submit {problemId, language, code}──► Submission API (Vercel function or Cloud Run)
                                                          │ 1. verify the Clerk session JWT
                                                          │ 2. validate and limit the input
                                                          │ 3. load the public suite + hidden fixture (server only)
                                                          │ 4. verifySuite(..., { includeHidden: true })
                                                          ▼
                                       Execution workers (Piston, isolated network)
                                                          │
                                                          ▼
                                       Results store (Firestore/Postgres): authoritative verdict
Browser ◄── redacted SuiteVerdict (no hidden data) ──────┘
```

- The submission API **never** runs learner code itself. It only talks to the workers.
- The workers run Piston, which uses isolate/cgroups for each run, in a dedicated VM or GKE node pool:
  - no egress (a network policy denying all outbound traffic)
  - a read-only root
  - unprivileged per-run users
- Piston's existing limits: `PISTON_RUN_TIMEOUT` 3 s, compile timeout 10 s, output 256 KB (`docker-compose.yml`). Add per-run memory (`run_memory_limit`, e.g. 256 MB), process count and file-size limits.
- `src/runner/harness.ts`, `judge()` in `run.ts` and `verifySuite` are plain TypeScript, so the server can import them. `run.ts`'s Monaco-based TypeScript compile has to be replaced on the server with the `typescript` package (`transpileModule` plus a type check).

### Threat model

| Threat | Mitigation |
|---|---|
| Forged verdicts from the browser | The server runs and judges. The browser only displays the verdict |
| Reading hidden tests | They're stored only server-side, outside the public repository (`PROVECODE_HIDDEN_DIR`). `verifySuite` redacts them, and they run in a separate execution from public cases |
| Hidden inputs leaking through output or errors | Hidden results are reduced to `{ allPassed }`. A failure is a bare `FAILED_HIDDEN`: no id, count, category or message |
| Probing hidden inputs with repeated submissions (code that behaves differently depending on the input) | Every hidden failure looks the same, plus per-user submission rate limits, a daily cap per problem, and an alert on many hidden failures in a row |
| Sandbox escape, network abuse | Piston isolate, a separate worker host, no egress, no secrets on workers |
| Resource exhaustion (fork bombs, infinite loops, huge output) | Run timeout, memory, process and output limits. A queue with bounded concurrency |
| API abuse | Clerk JWT required. Per-user rate limits (e.g. 10 submits/min). Body ≤ 64 KB. Code ≤ 50,000 characters. Problem ids allowlisted. Same-origin checks like `api/leetcode.ts` |
| Replay or duplicate submissions | An idempotency key per submission, stored with the result |
| Secrets in logs | Never log code, tests or tokens. Log only ids, verdicts and durations |

### Browser execution

Browser execution stays only as a labelled **development or untrusted** mode. Results from it are never stored as authoritative, and the UI must say "checked in your browser (not verified)".

### Deployment instructions (once built)

1. Provision a worker host. For example, a GCE VM with Docker, or GKE with a gVisor node pool.
2. Run Piston from `docker-compose.yml`. Bind it to a private network only. Install runtimes with `node scripts/setup-piston.mjs` (Node and Python).
3. Deploy the submission API with `PISTON_URL` (private), `CLERK_SECRET_KEY` and database credentials as **server-side secrets**, never `VITE_` variables.
4. Deploy hidden fixtures with the API, from a private store. They must never go into the static site.
5. Point the frontend at `/api/submit`. Keep `VITE_RUNNER=browser` only as a labelled fallback.

## B. Python

- Piston already runs Python locally, and `harness.ts` has a Python driver. The hosted path needs the execution service (A), because the browser runner is JavaScript only.
- The order is: (1) Python through the service, with suites, syntax validation (Piston's compile step / `py_compile`), timeouts and regression tests; then (2) `tree-sitter-python` plus Python rule adapters for the Bug Hunt.
- The engine is already split by grammar: `GrammarId`, `parser.ts`'s `GRAMMAR_FOR` and `MutationRule.grammars`. Adding Python means adding a grammar entry and rules. The engine itself doesn't change.
- Until both steps are tested, Python keeps getting the Boss Round, and the docs must not claim Python Bug Hunts.

## C. Cross-device progress sync

### Today

Progress, drafts, submissions and attempts live in `localStorage` (`provecode.progress.v1`, `provecode.attempts.v1`, ...). Clerk sign-in syncs nothing.

### Identity

Firestore rules need a Firebase identity. The proposal: a server endpoint verifies the Clerk session and mints a **Firebase custom token** with `uid = clerkUserId`. The browser then signs in to Firebase with it. This needs a team decision (it touches Person 1's auth code and the Firebase project).

### Schema (version 1)

Stored in `users/{uid}/progress/{problemSlug}`:

```ts
interface ProgressDoc {
  schemaVersion: 1;
  slug: string;
  title: string;
  difficulty: "Easy" | "Medium" | "Hard";
  status: "attempted" | "proven";     // proven never downgrades
  firstAttemptAt: number;             // ms
  provenAt: number | null;
  updatedAt: number;                  // set by the server (serverTimestamp)
  bugHunt: { proven: number; notYet: number; rules: Partial<Record<BugRuleType, number>> };
  bossRound: { proven: number; notYet: number };
}
```

Stored in `users/{uid}/events/{eventId}`, an append-only log used for streaks and achievements:

```ts
interface ProgressEvent { schemaVersion: 1; id: string /* uuid from the client */; type: "submitted" | "proven" | "not_yet"; slug: string; challenge: "Bug Hunt" | "Boss Round" | null; at: number }
```

- **Not stored:** learner code, explanations, pasted text and typing counts. These are sensitive or unnecessary. Drafts stay local.
- **Streaks and achievements** are computed from `events`, not stored as counters that could drift.

### Merge rules

These make the sync safe under offline edits, retries, duplicates and conflicts:

- Events are idempotent by `id`. A retry writes the same document again.
- For each problem, `status = max(local, remote)` with `proven > attempted`. Counters are recomputed from events. `provenAt` takes the earliest non-null value.
- Offline changes queue in `localStorage` (`provecode.syncQueue.v1`) and are retried with backoff. The UI shows "Syncing…", "Synced", "Offline, will sync" and "Sync failed, retry".

### Migrating existing local progress

On the first sign-in on a device:
1. Read `provecode.progress.v1` and `provecode.attempts.v1`.
2. Turn each entry into events with fresh ids.
3. Upload them with the merge rules.
4. Mark `provecode.migrated.v1 = uid`.

Local data is **never deleted** by the migration, so a failed or partial upload loses nothing.

### Acceptance tests to write when it's built

- Progress made on device A appears after signing in on device B.
- Offline edits sync later, with no duplicates.
- A conflicting status resolves to `proven`.
- Local progress made before sign-in survives.

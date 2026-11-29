# ProveCode

A coding-practice platform that checks you understand the code you submit. Solve a problem, and once your solution passes, ProveCode injects a small bug into **your own code**. You then have a limited time (the Bug Hunt) to find it, fix it and explain it. If no fair bug can be injected, you get a Boss Round instead: predict what your own code returns for a new input.

Problems come from LeetCode's public problem set. Your code runs in a sandbox on a local [Piston](https://github.com/engineer-man/piston) server.

## Quick start

```bash
npm install
npm run backend   # needs Docker running: starts Piston and installs language runtimes
npm start         # http://127.0.0.1:5173
```

Without the backend, the app still works, but Run reports that the code runner is unavailable.

| Script | What it does |
|---|---|
| `npm start` | Dev server. It also proxies `/api/leetcode` to LeetCode and `/api/run` to Piston. |
| `npm run build` | Typecheck, then a production build into `dist/`. |
| `npm run preview` | Serve `dist/` (with the same proxies). |
| `npm run typecheck` / `npm run dev` | Typecheck once / in watch mode. |
| `npm run backend` / `backend:stop` | Start or stop the Piston code runner (Docker). |
| `npm run flags:seed` | Create the feature flags in a Flagsmith project (see below). |

## Project structure

```
index.html              Page markup: workspace and catalog containers, demo problem template
src/
  main.ts               App state, routing (catalog <-> workspace) and the Run / Submit / Hint flows
  contracts.ts          Shared types between the three developer tracks

  person1/              Track 1: editor telemetry, Bug Hunt session (timer), Firestore stub
  person2/              Track 2: bug-injection engine (rule-based code mutations)
  person3/              Track 3: hints, Bug Hunt and Boss Round grading (no AI model)
  challenges/           Boss Round inputs and answers, and the rules behind hints
  mocks/                Day-1 mock responses used by the demo problem

  catalog/              Home page: problem catalog, daily-problem calendar, progress ring
  workspace/            Problem page: editor, language picker, resizable panels, drawer, feedback
  runner/               Running code: test harness, Piston client, TypeScript compile, results view
  leetcode/             LeetCode client: problem list, details, counts, daily problem
  learner/              Anonymous learner id and local data: progress, drafts, submissions
  flags/                Feature flags: Flagsmith client and flag definitions (flags.json)
  ui/                   Shared UI helpers: popover menu, DOM helpers
  styles/               Workspace CSS, imported in cascade order through styles/app.css

scripts/                setup-piston.mjs (install runtimes), seed-flagsmith.mjs (create flags)
docker-compose.yml      Piston code runner
```

## How the main pieces fit

- **Routing.** Without a `?problem=` parameter you get the catalog. `?problem=demo` opens the built-in demo problem, and `?problem=<slug>` opens a LeetCode problem. Back and forward work between them.
- **Run.** In `runner/`, your code is wrapped in a driver for its language. The driver reads the test cases on stdin and converts `ListNode`/`TreeNode` arguments. It supports functions that change their input in place and "design a class" problems. Piston runs the program, and the results are compared with the expected outputs (JSON-aware, 1e-5 tolerance for floating-point numbers). TypeScript is type-checked and compiled in the browser by Monaco's TypeScript worker, then run on Node. Supported languages: JavaScript, TypeScript and Python. Java and C++ aren't supported yet.
- **Submit.** It runs the example tests first; code that can't be tested isn't submitted. If they pass, person2's engine injects bugs into your code and really runs each one until it finds one that breaks a test. Then the Bug Hunt starts, with the editor locked; your own code comes back when it ends. If no fair bug is found, you get the Boss Round instead.
- **Bug Hunt and Boss Round.** A Bug Hunt is proven by picking the broken line and giving a fix that passes the example tests. An explanation is required and shown back to you, but its meaning isn't graded. A Boss Round's answer comes from running your own code on a changed example. Neither uses AI.
- **Hints** come from your last run, your code, the problem's own hints or the current challenge.
- **Checking answers.** The order is ignored where the problem allows it, and alternatives listed in the examples are accepted. If a problem has several right answers and yours isn't one of those shown, the result is "Finished" (can't be checked), not "Wrong Answer". These rules are read from the description (`leetcode/answerRules.ts`), so unusual wording can be missed.
- **Phones and tablets** show one view at a time: Problem, Code or Tests. `?tab=hints` and `?tab=submissions` link straight to those tabs.
- **Custom testcases.** You can add up to five per problem. They're checked against the problem's signature before Run uses them. Submit only uses the examples.
- **Catalog filters** are kept in the URL, so a filtered view can be shared and Back restores it.
- **Saved data.** Progress, code drafts (per problem and language), custom testcases, submission history and panel sizes are stored in `localStorage` for now (there are no accounts yet).

## Feature flags (Flagsmith)

All flags and their defaults are defined in [`src/flags/flags.json`](src/flags/flags.json). Without a Flagsmith key, the app uses those defaults and never contacts Flagsmith.

| Flag | Purpose |
|---|---|
| `code_runner` | Kill switch for the code runner (hides Run; Submit skips tests) |
| `verify_mutations` | Run injected bugs to check they really break a test |
| `runnable_languages` | Which languages may run (e.g. roll a language out or pull it back) |
| `bug_hunt_seconds` | Bug Hunt time limit (15–600 s) |
| `leetcode_catalog` | Kill switch for the LeetCode library (demo problem only) |
| `show_demo_button` | Show the Demo challenge button in the catalog sidebar (desktop) |

Flags are evaluated per learner: Flagsmith receives an anonymous id plus the traits `proven_count`, `attempted_count` and `preferred_language`, so you can use segments and percentage rollouts.

To connect Flagsmith (Cloud or self-hosted):

1. Copy `.env.example` to `.env.local`.
2. Set `VITE_FLAGSMITH_ENVIRONMENT_KEY`. Add `VITE_FLAGSMITH_API_URL` only if you self-host.
3. Run `npm run flags:seed`, with `FLAGSMITH_ADMIN_API_KEY` and `FLAGSMITH_PROJECT_ID` set, to create the flags.

## Notes

- **LeetCode access.** LeetCode has no official API. The dev server proxies its GraphQL endpoint, so a production deployment needs a server-side proxy. LeetCode can change or rate-limit that endpoint at any time; `leetcode_catalog` is the kill switch if that happens.
- **Piston's privileges.** Piston runs in privileged mode so it can create its per-run sandboxes, and it listens only on localhost.

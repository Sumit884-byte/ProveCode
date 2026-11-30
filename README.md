# ProveCode

**Live demo:** https://provecode-indol.vercel.app

A coding-practice platform that checks you understand the code you submit. Solve a problem, and once your solution passes, ProveCode injects a small bug into **your own code**. You then have a limited time (the Bug Hunt) to find it, fix it and explain it. If no fair bug can be injected, you get a Boss Round instead: predict what your own code returns for a new input.

Problems come from LeetCode's public problem set. Locally, your code runs in a sandbox on a [Piston](https://github.com/engineer-man/piston) server. On the hosted site, JavaScript and TypeScript run in a sandbox in your browser.

## Try the demo

1. Open the [demo problem](https://provecode-indol.vercel.app/?problem=demo&tab=hints). You don't need to sign in.
2. To try a hint, change `arr[0]` to `0` on line 2, click **Run**, then click **Hint**. The label on each hint shows where it came from.
3. Click **Load Working Solution**, then **Submit** to start the Bug Hunt.
4. Pick the broken line, fix it and explain what was wrong. If you prove it, you get a **Proven Mastery** card.

On-device hints need desktop Chrome with Gemini Nano downloaded (see [Setup](#setup)), and the first one can take longer while the model loads. Otherwise, Auto mode uses Gemini in the cloud.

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
| `npm test` | Unit and integration tests (Vitest). |
| `npm run backend` / `backend:stop` | Start or stop the Piston code runner (Docker). |
| `npm run flags:seed` | Create the feature flags in a Flagsmith project (see below). |
| `npm run experiment:simulate` | Send clearly labelled simulated visits to the A/B test (see below). |

## Project structure

```
index.html              Page markup: workspace and catalog containers, demo problem template
src/
  main.ts               App state, routing (catalog <-> workspace) and the Run / Submit / Hint flows
  contracts.ts          Shared types between the three developer tracks

  person1/              Track 1: editor telemetry, Bug Hunt session (timer), Firestore stub
  person2/              Track 2: bug-injection engine (Tree-sitter AST mutations, verified by running them)
  person3/              Track 3: hints, Bug Hunt and Boss Round grading
  auth/                 Optional sign-in with Clerk, and its link to Flagsmith
  firebase/             Firebase app, App Check and AI Logic setup, loaded on first use
  ai/                   Hybrid AI: on-device/cloud routing, hints and explanation reviews
  challenges/           Boss Round inputs and answers, and the rules behind hints
  mocks/                Day-1 mock responses used by the demo problem

  catalog/              Home page: problem catalog, daily-problem calendar, progress ring
  analytics/            Analytics page: calculations, charts and labeled sample data
  workspace/            Problem page: editor, language picker, resizable panels, drawer, feedback
  runner/               Running code: test harness, Piston client, TypeScript compile, results view
  leetcode/             LeetCode client: problem list, details, counts, daily problem
  learner/              Anonymous learner id and local data: progress, drafts, submissions, attempts
  flags/                Feature flags: Flagsmith client and flag definitions (flags.json)
  ui/                   Shared UI helpers: popover menu, DOM helpers
  styles/               Workspace CSS, imported in cascade order through styles/app.css

scripts/                setup-piston.mjs (install runtimes), seed-flagsmith.mjs (create flags),
                        simulate-experiment.mjs (simulated A/B test visits)
docker-compose.yml      Piston code runner
```

## How the main pieces fit

- **Routing.** Without a `?problem=` parameter you get the catalog. `?problem=demo` opens the built-in demo problem, and `?problem=<slug>` opens a LeetCode problem. Back and forward work between them.
- **Run.** In `runner/`, your code is wrapped in a driver for its language. The driver reads the test cases on stdin and converts `ListNode`/`TreeNode` arguments. It supports functions that change their input in place and "design a class" problems. Piston runs the program, and the results are compared with the expected outputs (JSON-aware, 1e-5 tolerance for floating-point numbers). TypeScript is type-checked and compiled in the browser by Monaco's TypeScript worker, then run on Node. Supported languages: JavaScript, TypeScript and Python. Java and C++ aren't supported yet.
- **Submit.** It runs the example tests first; code that can't be tested isn't submitted. If they pass, person2's engine parses your code with Tree-sitter, makes one single-line change to the syntax tree, and really runs it until one breaks a test (see [Bug injection](#bug-injection)). Then the Bug Hunt starts, with the editor locked; your own code comes back when it ends. If no fair bug is found, or no bug can be run, you get the Boss Round instead.
- **Bug Hunt and Boss Round.** A Bug Hunt is proven by picking the broken line and giving a fix that passes the example tests. You also have to explain the bug. With AI set up, the explanation is reviewed (see below); without it, the result is based on your fix. A Boss Round's answer comes from running your own code on a changed example, without AI.
- **Proven Mastery card.** It appears when you prove a Bug Hunt or Boss Round. It shows your time (for a Boss Round, how long checking your answer took) and what checked your answer: Gemini Nano, Gemini in the cloud or built-in rules. When it names a Gemini model, that model reviewed your explanation; tests still checked your fix. **Copy Proof Badge** copies a text summary made in your browser, so it's for sharing and isn't verified proof.
- **Load Working Solution** is only on the demo problem. It fills in a correct TypeScript solution so you can get to the Bug Hunt quickly.
- **Hints** come from AI when it's available. Otherwise, and always during challenges, they come from fixed rules based on your last run, your code, the problem's own hints or the current challenge.
- **Checking answers.** The order is ignored where the problem allows it, and alternatives listed in the examples are accepted. If a problem has several right answers and yours isn't one of those shown, the result is "Finished" (can't be checked), not "Wrong Answer". These rules are read from the description (`leetcode/answerRules.ts`), so unusual wording can be missed.
- **Phones and tablets** show one view at a time: Problem, Code or Tests. `?tab=hints` and `?tab=submissions` link straight to those tabs.
- **Custom testcases.** You can add up to five per problem. They're checked against the problem's signature before Run uses them. Submit never uses them.
- **Catalog filters** are kept in the URL, so a filtered view can be shared and Back restores it.
- **Analytics** (`?view=analytics`). Each accepted submission is one attempt, in exactly one group: *Proven, no signals*, *Worth a review* (60% or more of the entered characters pasted, or left the tab 2 or more times) or *Still practicing*. Signals can't show who or what wrote the code, including whether AI did, and they don't affect grading. Only counts are saved, never pasted text. Copying or moving code within the editor doesn't change them, and cleared code that's restored gets its counts back. They run in the browser, so a learner can avoid or edit them. `&sample=1` shows made-up data, always labeled as such.
- **Saved data.** Progress, code drafts (per problem and language), custom testcases, submission history, analytics counts and panel sizes are stored in `localStorage`, even when you're signed in.

## Hybrid AI (Firebase AI Logic)

All AI goes through [Firebase AI Logic](https://firebase.google.com/docs/ai-logic), using Gemini Nano on the device (desktop Chrome) and Gemini in the cloud. Without a Firebase config, the app works without AI.

In the Hints tab, learners choose where AI runs:

| Mode | Where AI runs |
|---|---|
| **Auto (Hybrid)** | On the device or in the cloud, in the order below |
| **On-Device** | Only on the device |
| **Cloud** | Only in the cloud, even if the on-device model is ready |
| **Rules Only** | No AI |

In On-Device and Cloud modes, if that model can't answer, the app doesn't try the other one. It uses the "If neither works" result below. In Auto:

| Feature | First choice | Then | If neither works |
|---|---|---|---|
| Hints while solving | On device | Cloud | Built-in hints |
| Reviewing a Bug Hunt explanation | Cloud | On device | Not reviewed; the result is based on the fix |

- **Tests come first.** Your fix has to pass the tests, or restore the original line, before AI reviews your explanation. Only the cloud model rating it "incorrect" can withhold Proven. The on-device model only gives feedback, because small models are less reliable at judging partly right answers.
- **Fallbacks.** The SDK's `PREFER_*` modes choose by availability. In Auto, the app also tries the other model if one fails partway or gives an unusable answer (`src/ai/hybrid.ts`).
- **Status.** The labels under the mode buttons show the mode's expected source, the App Check setup and whether the browser is online. "App Check: Active" means it's configured, not that a request has passed. To see where an answer really came from, check the label on the hint or review.
- **Privacy.** In Auto and Cloud, code and explanations may be sent to Google's Gemini. Problem descriptions are never sent, only the title and topics. Every AI hint and review says where it ran, as reported by the SDK.

### Setup

1. Create a project in the [Firebase console](https://console.firebase.google.com/) and add a **Web app** to it. Put its config values in `.env.local` (see `.env.example`).
2. Open **AI Logic**, click **Get started** and choose the **Gemini Developer API**.
3. Restart `npm start`. Make a code change in a problem and click **Hint** (in **Auto (Hybrid)** mode). If no on-device model is ready, the browser console shows an App Check debug token. Register it under **App Check > Apps > Manage debug tokens**. **Keep it secret.** Firebase enforces App Check for AI Logic, so cloud requests fail without it. To see the token when the on-device model is ready, submit a Bug Hunt answer with the right line and a working fix.
4. For builds, register the web app in App Check with **reCAPTCHA Enterprise**, and set `VITE_FIREBASE_RECAPTCHA_SITE_KEY`. Allow your site's domain for that key, but not `localhost`. Builds fail if they would include the debug token.
5. For on-device AI, use a recent desktop version of Chrome (Firebase's docs say 139 or later) on a computer that supports Gemini Nano. Then use the download link in the Hints tab. If the model isn't available, check the [current Chrome requirements](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started).

## Sign-in (Clerk, optional)

Set `VITE_CLERK_PUBLISHABLE_KEY` in `.env.local` to the **publishable** key (`pk_...`) from [Clerk's API keys page](https://dashboard.clerk.com/~/api-keys), then restart the app. The profile icon becomes a **Sign in** button, or the account menu once signed in. Without a key, nothing from Clerk loads.

- **Never use the secret key (`sk_...`)**: `VITE_` values can end up in the browser. The app and its builds refuse to start if one begins with `sk_test_` or `sk_live_`.
- If Flagsmith is also set up, signing in switches its identity to the learner's Clerk user ID (see [Feature flags](#feature-flags-flagsmith)). This can change which flags they get.
- Signing in is optional. It doesn't sync progress between devices or keep it separate for people sharing a browser, because progress is stored in the browser. It also doesn't protect anything: before a server trusts a user, it has to verify Clerk's session token.
- Test (`pk_test_`) and live (`pk_live_`) keys belong to separate Clerk instances. Users aren't shared between them, and a live instance needs a domain you own and its DNS records. See [Clerk's production guide](https://clerk.com/docs/guides/development/deployment/production).
- Apps that use the same Clerk instance share its users.

## Deploying to Vercel

`vercel.json` sets up the build, and the hosted version differs from the local one in two ways:

- **Running code.** Vercel can't run Piston, so `VITE_RUNNER=browser` runs JavaScript and TypeScript in the learner's browser: in a worker, inside a sandboxed iframe with its own origin and no network access (`src/runner/browserRunner.ts`). Python isn't available. Results come from the learner's browser, so they can be faked there.
- **LeetCode.** `api/leetcode.ts` forwards only the app's exact queries (`src/leetcode/queries.ts`). LeetCode has no official API: check its terms before making the site public, and expect that it may block the server. Turn off the `leetcode_catalog` flag to show only the demo.

In the Vercel project, set `VITE_FLAGSMITH_ENVIRONMENT_KEY`, `VITE_CLERK_PUBLISHABLE_KEY` (if you use sign-in) and the `VITE_FIREBASE_*` values from `.env.example`, **except `VITE_FIREBASE_APPCHECK_DEBUG_TOKEN`**, which must never be used in a deployment. Then run `vercel --prod`. To avoid uploading uncommitted changes, deploy from a clean checkout. For cloud AI, also add the site's domain to the reCAPTCHA Enterprise key.

## Feature flags (Flagsmith)

All flags and their defaults are defined in [`src/flags/flags.json`](src/flags/flags.json). Without a Flagsmith key, the app uses those defaults and never contacts Flagsmith.

| Flag | Purpose |
|---|---|
| `code_runner` | Kill switch for the code runner (hides Run; Submit skips tests) |
| `verify_mutations` | Run injected bugs to check they really break a test. Off (or `code_runner` off): every submission gets the Boss Round, because an unrun bug is never used |
| `runnable_languages` | Which languages may run (e.g. roll a language out or pull it back) |
| `bug_hunt_seconds` | Bug Hunt time limit (15–600 s) |
| `leetcode_catalog` | Kill switch for the LeetCode library (demo problem only) |
| `hybrid_ai` | Kill switch for AI; its value is the cloud Gemini model |
| `show_demo_button` | Show the Demo challenge button in the catalog sidebar (desktop) |
| `bug_hunt_failing_case` | A/B test: show the failing test in the Bug Hunt (see [Experiment](#experiment-showing-the-failing-test)) |

Flags are evaluated per learner. Flagsmith receives an anonymous id or, once someone signs in with Clerk, their Clerk user ID. Either way, it also gets the traits `proven_count`, `attempted_count` and `preferred_language`. This lets you use segments and percentage rollouts.

To connect Flagsmith (Cloud or self-hosted):

1. Copy `.env.example` to `.env.local`.
2. Set `VITE_FLAGSMITH_ENVIRONMENT_KEY`. Add `VITE_FLAGSMITH_API_URL` only if you self-host.
3. Run `npm run flags:seed`, with `FLAGSMITH_ADMIN_API_KEY` and `FLAGSMITH_PROJECT_ID` set, to create the flags, except the multivariate `bug_hunt_failing_case` (see below).

## Experiment: showing the failing test

> **Status (Nov 30, 2026):** run once, with **simulated traffic only**. No real learners took part. The experiment was built and run after the Toggle Wars deadline (8:00 PM IST on Nov 29, 2026).
>
> | Version | Success rate we set | Visitors | Got Proven |
> |---|---|---|---|
> | `control` | 40% | 207 | 94 (45.4%) |
> | `failing_case` | 50% | 193 | 97 (50.3%) |
>
> Flagsmith reported a 10.7% relative lift for `failing_case`, with a 95% interval of −12.1% to +33.4% and an 82.1% chance to win (results as of 01:27 AM IST). The interval includes zero, so **there is no clear winner**. We chose the success rates, so this only shows that the setup works. It says nothing about whether the failing test helps real learners.

**Hypothesis:** showing learners the test that the injected bug breaks helps more of them complete the Bug Hunt.

| | |
|---|---|
| Flag | `bug_hunt_failing_case` (multivariate, 50/50) |
| `control` | The failing test stays hidden |
| `failing_case` | The form shows the test's input, expected output and actual output |
| Exposure | A Bug Hunt opens with a failing test available, whichever version is shown. Boss Rounds don't count. |
| Primary metric | `bug_hunt_proven` (**Occurrence**, expected to increase): the share of exposed learners who get Proven in a Bug Hunt at least once |

Flagsmith picks the version from the learner's ID, so it stays the same on every visit. Signing in changes that ID, so the learner may then get a different version and count as another person. A Bug Hunt already in progress keeps its version, and its result counts for the ID it started with. Hints work the same in both versions and can reveal the failing test in either, which could make the difference look smaller.

Nothing is tracked unless the learner is in a running experiment. Exposure events include their Flagsmith ID and version; completion events include the ID. Either can also include the traits listed above. Neither includes their code or answers. The code is in [`failingCaseExperiment.ts`](src/workspace/failingCaseExperiment.ts) and `startExperiment()` in [`src/flags/index.ts`](src/flags/index.ts). If you self-host Flagsmith, also set `VITE_FLAGSMITH_EVENTS_URL`; without it, no experiment events are sent.

### Set it up

You need the [Flagsmith CLI](https://docs.flagsmith.com/integrating-with-flagsmith/CLI) v2 or later. Flagsmith Experimentation is in beta.

1. Run `flagsmith login`, then `flagsmith init --project <project> --environment <environment key>`.
2. In the environment's settings, open **Warehouse**, choose **Flagsmith** and enable it (Flagsmith Cloud only). For other options, see [Connect a warehouse](https://docs.flagsmith.com/experimentation/connect-a-warehouse).
3. Create the flag. The variation must have a key, or its exposures won't be recorded:

   ```sh
   flagsmith feature create bug_hunt_failing_case --value control --enabled
   flagsmith feature variant add bug_hunt_failing_case --value failing_case --key failing_case --weight 0
   flagsmith feature get bug_hunt_failing_case --json
   ```

4. In the dashboard, create an **Occurrence** metric with the event name `bug_hunt_proven`, where higher is better.
5. Create an experiment on the flag with the hypothesis above, a 100% rollout, an even split and that metric as the primary one, expected to increase. Launch it. This locks the flag's settings.

### Simulated traffic

`npm run experiment:simulate` sends **made-up visits** through the real Flagsmith SDK. Flagsmith assigns each visitor a version, but **you choose each version's success rate**. This only tests the setup: it can't show whether the failing test helps real learners. Label any results or screenshots as simulated, and include the success rates you chose.

Use a separate Flagsmith environment, so simulated visits don't mix with real learners. Enable its warehouse and create the metric and experiment there too. The script refuses to use the app's key if it finds it in your shell or `.env` files. It can't see keys set only in Vercel, so check that one yourself.

```sh
export FLAGSMITH_SIMULATION_ENVIRONMENT_KEY=<client-side key of the simulation environment>
# Shows the plan. Add --send to send the visits.
npm run experiment:simulate -- --visitors 400 --control-rate 0.4 --failing-case-rate 0.5
```

These rates are examples, not findings. Choose yours before the run, and don't rerun it until you get a result you like. Simulated visitors have IDs starting with `simulated_` and the trait `simulated: true`.

## Bug injection

`src/person2/` makes the Bug Hunt's bug without AI. It follows these steps:

1. Parse the accepted code with [Tree-sitter](https://tree-sitter.github.io/) (`web-tree-sitter` plus the `tree-sitter-javascript` and `tree-sitter-typescript` WASM grammars). Code with a syntax error is refused.
2. Collect candidate edits. Each changes one operator, literal or expression on a single line, never inside comments or strings.
3. Run the accepted code against the examples. It must pass all of them.
4. Try the candidates one at a time, at most 6 runs. Each is re-parsed and then really run with `runner/run.ts`. The first one that gives a wrong answer or throws on a specific example is used, and that example is shown as the failing test case. Mutants that still pass, don't compile, time out or can't be checked are skipped. If the runner is unavailable, the engine stops.

| Rule | Edits |
|---|---|
| `OFF_BY_ONE` | `<`↔`<=`, `>`↔`>=`, `i + 1` → `i`, `xs.length - 1` → `xs.length` |
| `OPERATOR_FLIP` | `&&`↔`\|\|`, `+`↔`-` (not for strings), `Math.min`↔`Math.max` |
| `RETURN_TAMPER` | `return true`↔`return false`, `return a === b` → `return a !== b` (and `==`/`!=`), `return 0` → `return 1` |
| `LOOP_INIT_SHIFT` | `for (let i = 0; ...)` → `for (let i = 1; ...)` (any integer start, plus one) |
| `BOUNDARY_NEGATION` | `if (x)` → `if (!x)`, `if (a < b)` → `if (!(a < b))`, `if (!x)` → `if (x)` (also `while`, `do`, `?:`) |

v2 rules are tried only after every v1 candidate. They are:
- `<`↔`>` and `===`↔`!==` anywhere
- `true`↔`false`
- negating one part of an `&&`/`||` condition
- returning a different in-scope variable
- making a `for` loop stop one step early

See [docs/roadmap/phase-2-mutation-v2.md](docs/roadmap/phase-2-mutation-v2.md).

Only JavaScript and TypeScript have a grammar. Python and the other languages always get the Boss Round.

## Verification scope and current limitations

- **Submit checks the visible tests only.** The demo problem runs its public suite: the examples plus edge, boundary and regression tests. A pass is labelled **"Accepted (public tests only)"**. LeetCode problems run their examples, and a pass is labelled **"Accepted (visible tests only)"**. No hidden tests are run, and every result today is a local, untrusted check. The submission history and screen-reader announcements use the same labels. Full acceptance needs a trusted server that runs the hidden tests, and that doesn't exist yet. The test-suite model (`src/verification/`) and the demo problem's public edge cases are ready for it. See [docs/roadmap/phase-1-verification.md](docs/roadmap/phase-1-verification.md).
- **Hidden tests aren't in this repository**, which is public. Real ones are kept outside it (`server/fixtures/README.md`), and the tests use synthetic ones. Run `npm run check:leaks` after a build to scan `dist/`.
- **Results come from the learner's browser.** Locally the browser judges Piston's output, and on the hosted site the browser runs the code. Neither is tamper-proof.
- **Progress stays in this browser**, even when you're signed in.
- **No learning study has been run yet.** See [docs/roadmap/](docs/roadmap/README.md) for the plan, the threat model and status.

## Notes

- **LeetCode access.** LeetCode has no official API. The dev server proxies its GraphQL endpoint, so a production deployment needs a server-side proxy (on Vercel, `api/leetcode.ts`). LeetCode can change or rate-limit that endpoint at any time; `leetcode_catalog` is the kill switch if that happens.
- **Piston's privileges.** Piston runs in privileged mode so it can create its per-run sandboxes, and it listens only on localhost.

## License

[MIT](LICENSE)

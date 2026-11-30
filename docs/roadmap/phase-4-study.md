# Phase 4: learning effectiveness study

**Status: a proposed evaluation plan.** No study has been run, no learner data has been collected, and ProveCode makes no claim that it improves learning. Collecting any data first needs ethics approval, Phase 3's identity and storage, and a consent UI.

**This isn't the Flagsmith experiment.** `main` has the team's `bug_hunt_failing_case` A/B test and a recorded run of **simulated** traffic, with success rates chosen by whoever ran the script. That run only shows the experiment works from start to finish. It isn't evidence about learners, and its `bug_hunt_proven` metric measures one UI variant's in-app outcome, not learning on unfamiliar code. If this study is run, the experiment's flag must stay fixed for study participants so it doesn't confound the conditions.

## Research question

Does practising with Bug Hunts improve learners' ability to find and fix bugs in **unfamiliar** code, compared with solving problems without Bug Hunts?

## Design

A randomised pre/post comparison-group study. Observational data alone can't support causal claims, so participants are randomly assigned to a condition.

| Condition | What the learner does |
|---|---|
| Treatment | Normal ProveCode: Bug Hunt (or Boss Round) after each accepted solution |
| Comparison | The same problems and the same time, with the challenge replaced by a "review your solution" step |

The assignment uses a Flagsmith segment keyed on the pseudonymous study id, 50/50, and is fixed per participant.

1. **Baseline assessment (pre).** 6 debugging items on short functions the participant has never seen. Each item has one planted bug and is scored on:
   - (a) the correct line
   - (b) a fix that passes hidden tests
   - (c) a correct explanation, rated blind by two raters with a rubric
2. **Practice period.** For example 2 weeks, with at least 8 problems.
3. **Follow-up (post).** A parallel form of 6 new items, balanced for difficulty against the baseline. Half the participants get form A first and half get form B, to counter order effects.
4. **Retention.** A third parallel form 4 weeks later.
5. **Transfer.** Some items use a bug category or problem type that wasn't practised.

## Outcome measures

These are learning measures, not engagement:

- **Debugging accuracy:** the proportion of items with the correct line.
- **Independent fixes:** the proportion with a passing fix **without hints**.
- **Explanation quality:** the rubric score.
- **Retention:** the change from post to the 4-week follow-up.
- **Transfer:** accuracy on items unlike the practice problems.

Time spent, clicks, streaks and problems attempted are **engagement** metrics. They're reported separately and never presented as evidence of learning.

## Analysis

- The primary outcome is the post-test score, adjusted for the baseline (ANCOVA), treatment against comparison, with a 95% CI and an effect size.
- Analysis is per protocol and intention-to-treat. Dropout is reported per condition.
- Planned limitations to report:
  - a self-selected sample
  - a short duration
  - assessment items written by the team
  - possible contamination between conditions
  - limited generalisation beyond these problem types

## Event schema (version 1)

These events are recorded **only after consent**, stored under a pseudonymous `studyId` (a random UUID that isn't the Clerk ID) and kept separate from account data.

| Event | Fields (beyond `schemaVersion`, `eventId`, `studyId`, `at`, `condition`) |
|---|---|
| `assessment_item_answered` | `form` (A/B/C), `itemId`, `lineCorrect`, `fixPasses`, `hintsUsed`, `durationSec` |
| `challenge_started` | `problemId`, `kind` (Bug Hunt/Boss Round), `ruleApplied` |
| `bug_line_selected` | `problemId`, `correct` (boolean), `secondsSinceStart` |
| `fix_submitted` | `problemId`, `passes` (boolean), `attempt` (n) |
| `hint_used` | `problemId`, `level` |
| `challenge_completed` | `problemId`, `verdict` (PROVEN/NOT_YET), `durationSec` |

**Never collected:** names, emails, Clerk IDs, IP addresses, the learner's code, explanation text (rubric scores only, assigned by raters inside a restricted tool) and pasted content.

## Consent and privacy

- **Opt-in.** The study is off by default. A consent screen explains:
  - the purpose
  - what's collected and what isn't
  - who can see it
  - the retention period (e.g. 12 months)
  - the right to withdraw at any time without consequence
- **Revocable.** "Leave the study" in settings stops collection immediately and deletes the participant's events. Deletion works by the pseudonymous id: the browser keeps its own `studyId`, and a deletion request is honoured server-side.
- **Consent is versioned.** A `consentVersion` is stored with each event. A changed notice requires consenting again.
- **Access.** Only the research team can read raw pseudonymous events. Nobody's individual performance is shown publicly or to other learners.

## Aggregate export

- The report shows, per condition and measure: n, mean, SD, CI, and the adjusted difference.
- Any cell with fewer than **10 participants is suppressed** (k-anonymity threshold).
- Exports contain no `studyId`s, timestamps finer than a day, or free text.

## Prerequisites before any data collection

1. Ethics or IRB approval, and a named data controller.
2. Phase 3 identity and storage. Events must be written server-side, not only to `localStorage`.
3. A consent UI and a settings "Leave the study" control (Person 1's area).
4. The assessment items written, reviewed and piloted.

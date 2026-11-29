// ============================================================================
// A/B test: does showing the test that the injected bug breaks help more
// learners complete the Bug Hunt?
//   control       the failing test stays hidden
//   failing_case  its input, expected and actual output are shown in the form
// Exposure: the Bug Hunt form opens. Outcome: bug_hunt_proven.
// ============================================================================

import type { ChallengeVerdict } from '../contracts';
import { startExperiment } from '../flags';

/** Must match the Flagsmith metric's event name exactly. */
export const PROVEN_EVENT = 'bug_hunt_proven';

export interface FailingCase {
  input: string;
  expectedOutput: string;
  actualOutput: string;
}

export interface FailingCaseExperiment {
  /** The case to show, or null to keep it hidden. */
  shownCase: FailingCase | null;
  recordVerdict(verdict: ChallengeVerdict): void;
}

/** Call when a Bug Hunt opens. The version stays the same until it's graded. */
export function startFailingCaseExperiment(failing: FailingCase): FailingCaseExperiment {
  // With nothing to show, both versions look the same, so it isn't an exposure
  if (!failing.input || !failing.expectedOutput) return { shownCase: null, recordVerdict: () => {} };
  const session = startExperiment('bug_hunt_failing_case');
  return {
    shownCase: session.value === 'failing_case' ? failing : null,
    recordVerdict: verdict => { if (verdict === 'PROVEN') session.track(PROVEN_EVENT); }
  };
}

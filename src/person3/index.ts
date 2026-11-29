// ============================================================================
// Person 3: Hints and verification
// Everything here runs without an AI model: Bug Hunt fixes and Boss Round
// answers are checked by really running code, and hints come from fixed
// rules (see src/challenges). To add a model later, put it behind these same
// methods and report it in `executedOn`; don't let it overrule the tests.
// ============================================================================

import {
  GradeBugHuntRequest,
  GradeBugHuntResponse,
  AdaptiveHintRequest,
  AdaptiveHintResponse,
  BossRoundRequest,
  BossRoundChallenge,
  GradeBossRoundRequest,
  GradeBossRoundResponse
} from "../contracts";
import { hintsFor } from "../challenges/hints";
import { outputsMatch } from "../runner/run";

const withoutSpaces = (text: string) => text.replace(/\s+/g, "");

export class ChallengeGrader {
  /**
   * Proven means the right line and a working fix. The explanation is
   * required and saved, but its meaning isn't graded. A missed bug isn't
   * revealed, because submitting again can bring the same one back.
   */
  async gradeBugHuntExplanation(request: GradeBugHuntRequest): Promise<GradeBugHuntResponse> {
    const started = performance.now();
    const lineMatched = request.actualBrokenLine === request.userSelectedLine;
    // Restoring the original line is right even if the tests can't run
    const restored = withoutSpaces(request.userFix) === withoutSpaces(request.originalLineText);
    const fixed = restored || request.fixPassesTests === true;

    let feedback: string;
    if (!request.userSelectedLine) {
      feedback = "You didn't submit an answer. Submit your code again for another try.";
    } else if (!lineMatched) {
      feedback = `The bug isn't on line ${request.userSelectedLine}. Submit again for another try.`;
    } else if (!fixed) {
      feedback = request.fixPassesTests === null
        ? "That's the right line, but your fix couldn't be tested. Submit again for another try."
        : "That's the right line, but the tests still fail with your fix. Submit again for another try.";
    } else {
      feedback = `You found the bug on line ${request.actualBrokenLine} and fixed it.`
        + `\n\nBroken:  ${request.mutatedLineText.trim()}\nYours:   ${request.userFix.trim()}`
        + `\n\nYour explanation: ${request.userExplanation}`;
    }
    return {
      verdict: lineMatched && fixed ? "PROVEN" : "NOT_YET",
      lineMatched,
      feedback,
      executedOn: "LOCAL_CHECKS",
      latencyMs: Math.round(performance.now() - started)
    };
  }

  /** Ask what the learner's own code returns for a new input. */
  async generateBossRoundChallenge(request: BossRoundRequest): Promise<BossRoundChallenge> {
    return {
      challengeId: `boss-${Date.now()}`,
      question: "What does your code return for this input?",
      input: request.prediction.input,
      expectedConcept: request.prediction.output,
      executedOn: "LOCAL_CHECKS"
    };
  }

  async gradeBossRoundAnswer(request: GradeBossRoundRequest): Promise<GradeBossRoundResponse> {
    const started = performance.now();
    const correct = outputsMatch(request.userAnswer, request.expectedConcept);
    return {
      verdict: correct ? "PROVEN" : "NOT_YET",
      feedback: correct
        ? `Right: your code returns ${request.expectedConcept}.`
        : `You answered ${request.userAnswer.trim()}, but your code returns ${request.expectedConcept}. Submit again for a new question.`,
      executedOn: "LOCAL_CHECKS",
      latencyMs: Math.round(performance.now() - started)
    };
  }
}

export class AdaptiveHintGenerator {
  /** The hint for this level, or a note that there are no more. */
  async generateHint(request: AdaptiveHintRequest): Promise<AdaptiveHintResponse> {
    const hints = hintsFor(request);
    return {
      hintText: hints[request.hintLevel - 1]
        ?? (request.bugHunt || request.predicting
          ? "That's every hint for this challenge."
          : "That's every hint for now. Change your code and run it again for new ones."),
      executedOn: "LOCAL_CHECKS",
      latencyMs: 0
    };
  }
}

// ============================================================================
// Person 3: Hints and verification
// Bug Hunt fixes and Boss Round answers are always checked by really running
// code. On top of that, Firebase AI Logic (src/ai) reviews explanations and
// writes hints; without it, explanations aren't reviewed and hints come from
// fixed rules (src/challenges). `executedOn` is what really ran.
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
import { aiHint, reviewExplanation } from "../ai/coach";
import { hintsFor } from "../challenges/hints";
import { outputsMatch } from "../runner/run";

const withoutSpaces = (text: string) => text.replace(/\s+/g, "");

const RATING_LABELS = {
  correct: "Good explanation",
  partly: "Partly explained",
  incorrect: "Explanation needs work"
};

/** AI hints per situation; after these, it's the built-in ones. */
const MAX_AI_HINTS = 3;

export class ChallengeGrader {
  /**
   * Proven needs the right line and a working fix. If both are right, AI
   * reviews the explanation: the cloud model rating it "incorrect" makes it
   * Not Yet. The on-device model only gives feedback, because small models
   * are unreliable at this. Nothing turns a failing fix into Proven.
   * A missed bug isn't revealed, because submitting again can bring the same
   * one back.
   */
  async gradeBugHuntExplanation(request: GradeBugHuntRequest): Promise<GradeBugHuntResponse> {
    const started = performance.now();
    const lineMatched = request.actualBrokenLine === request.userSelectedLine;
    // Restoring the original line is right even if the tests can't run
    const restored = withoutSpaces(request.userFix) === withoutSpaces(request.originalLineText);
    const fixed = restored || request.fixPassesTests === true;

    const review = lineMatched && fixed
      ? await reviewExplanation({
          language: request.language,
          originalLine: request.originalLineText,
          brokenLine: request.mutatedLineText,
          fix: request.userFix,
          explanation: request.userExplanation
        }).catch(() => null)
      : null;
    const explained = !(review?.rating === "incorrect" && review.reviewedOn === "CLOUD_GEMINI");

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
        + `\n\nYour explanation: ${request.userExplanation}`
        + (review
          ? `\n\n${RATING_LABELS[review.rating]}: ${review.feedback}`
            + (explained ? "" : "\n\nYour fix works, but a proven problem also needs a correct explanation. Submit again for another try.")
          : "\n\nNo AI reviewed your explanation, so this result is based on your fix.");
    }
    return {
      verdict: lineMatched && fixed && explained ? "PROVEN" : "NOT_YET",
      lineMatched,
      feedback,
      executedOn: review?.reviewedOn ?? "LOCAL_CHECKS",
      latencyMs: Math.round(performance.now() - started),
      review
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
    const started = performance.now();
    // No AI during challenges (it could give them away), or once every test
    // passes, or before there's any code to look at
    const inChallenge = request.bugHunt || request.predicting;
    const hasCode = request.currentCode.trim() && request.currentCode.trim() !== request.starterCode?.trim();
    if (!inChallenge && hasCode && request.lastRun?.verdict !== "Accepted" && request.hintLevel <= MAX_AI_HINTS) {
      const hint = await aiHint(request).catch(() => null);
      if (hint) {
        return {
          hintText: hint.value,
          executedOn: hint.source === "on_device" ? "ON_DEVICE_NANO" : "CLOUD_GEMINI",
          latencyMs: Math.round(performance.now() - started)
        };
      }
    }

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

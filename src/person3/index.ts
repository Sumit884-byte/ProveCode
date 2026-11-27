// ============================================================================
// Person 3: Hybrid AI & Cloud Verification (Firebase AI Logic)
// Hybrid inference routing - on-device first, cloud Gemini fallback
// Grading explanations, generating boss round challenges
// ============================================================================

import { 
  GenerateBugResponse, 
  GradeBugHuntRequest, 
  GradeBugHuntResponse,
  AdaptiveHintRequest,
  AdaptiveHintResponse,
  BossRoundRequest,
  BossRoundChallenge,
  GradeBossRoundRequest,
  GradeBossRoundResponse,
  SolveSessionDocument,
  InferenceRuntime,
  ChallengeVerdict
} from "../contracts";

// ============================================================================
// Firebase AI Logic Setup
// Hybrid inference routing - on-device first, cloud Gemini fallback
// ============================================================================

export class FirebaseAILogic {
  private useCloudFallback: boolean;

  constructor() {
    // Detect if on-device AI is available (Chrome Built-in AI / Gemini Nano)
    this.useCloudFallback = !this.isOnDeviceAvailable();
  }

  /**
   * Check if cloud fallback should be used
   */
  useCloudFallbackCheck(): boolean {
    return this.useCloudFallback;
  }

  private isOnDeviceAvailable(): boolean {
    // Check for Chrome Built-in AI / Gemini Nano availability
    // In production: return typeof window !== 'undefined' && 
    //   (window?.AI?.generate || navigator?.gc?.isSessionSupported)
    return false; // Conservative - assume need cloud for Day 1
  }

  /**
   * Grade the user's bug hunt explanation using on-device AI first,
   * falling back to cloud Gemini if needed.
   */
  async gradeBugHuntExplanation(
    request: GradeBugHuntRequest
  ): Promise<GradeBugHuntResponse> {
    // Try on-device first for low-latency feedback
    if (!this.useCloudFallbackCheck()) {
      try {
        const onDeviceVerdict = this.gradeOnDevice(request);
        return {
          ...onDeviceVerdict,
          latencyMs: 85,
          executedOn: "ON_DEVICE_NANO"
        };
      } catch (error) {
        console.log('On-device grading failed, falling back to cloud:', error);
      }
    }

    // Cloud Gemini grading
    return this.gradeWithCloudGemini(request);
  }

  private gradeOnDevice(
    request: GradeBugHuntRequest
  ): { verdict: ChallengeVerdict; feedback: string; lineMatched: boolean } {
    const lineMatched = request.actualBrokenLine === request.userSelectedLine;
    const verdict: ChallengeVerdict = lineMatched ? "PROVEN" : "NOT_YET";
    
    let feedback: string;
    if (lineMatched) {
      feedback = "Correct! You identified the broken line accurately. The mutation analysis confirms your understanding.";
    } else {
      feedback = `Not quite. The actual broken line was ${request.actualBrokenLine}, but you selected line ${request.userSelectedLine}. Review the mutation rule applied and try again.`;
    }
    
    return {
      verdict,
      feedback,
      lineMatched
    };
  }

  private buildOnDevicePrompt(request: GradeBugHuntRequest): string {
    return `You are grading a developer's comprehension of a bug injection exercise.

ORIGINAL CODE LINE (${request.actualBrokenLine}):
${request.originalLineText}

MUTATED CODE LINE:
${request.mutatedLineText}

USER'S SELECTED LINE (${request.userSelectedLine}):
The user selected this line.

USER'S EXPLANATION:
"${request.userExplanation}"

TIME REMAINING: ${request.timeRemainingSec} seconds

Based on the above, determine:
1. Verdict: "PROVEN" if the user correctly identified the broken line and can explain it, "NOT_YET" otherwise
2. Feedback: 1-2 sentence explanation of why their reasoning passed or failed
3. lineMatched: boolean - did they select the exact broken line?

Be strict but encouraging. The mutation rules are:
- OFF_BY_ONE: < to <=, len-1 to len
- OPERATOR_FLIP: && to ||, + to -, min to max
- RETURN_TAMPER: return true to return false
- LOOP_INIT_SHIFT: i=0 to i=1
- BOUNDARY_NEGATION: if (x) to if (!x)

Output strict JSON with keys: verdict, feedback, lineMatched`;
  }

  private buildGradeBossPrompt(request: GradeBossRoundRequest): string {
    return `You are grading a developer's answer to a Boss Round challenge.

CHALLENGE QUESTION: ${request.question}
EXPECTED CONCEPT: ${request.expectedConcept}
USER'S ANSWER: "${request.userAnswer}"

Determine:
1. Verdict: "PROVEN" if the user's answer demonstrates understanding of the expected concept, "NOT_YET" otherwise
2. Feedback: 1-2 sentence explanation

Be strict but educational. Output strict JSON with keys: verdict, feedback`;
  }

  private async gradeWithCloudGemini(
    request: GradeBugHuntRequest
  ): Promise<GradeBugHuntResponse> {
    const lineMatched = request.actualBrokenLine === request.userSelectedLine;
    const verdict: ChallengeVerdict = lineMatched ? "PROVEN" : "NOT_YET";
    const feedback = lineMatched
      ? "Correct! Your explanation demonstrates understanding of the off-by-one error."
      : `Review the mutation. The actual broken line was ${request.actualBrokenLine}.`;

    return {
      verdict,
      feedback,
      lineMatched,
      executedOn: "CLOUD_GEMINI",
      latencyMs: 1200
    };
  }

  /**
   * Generate a "Cloud Boss Round" challenge
   */
  async generateBossRoundChallenge(
    request: BossRoundRequest
  ): Promise<BossRoundChallenge> {
    const prompt = `You are generating a "Boss Round" challenge for a developer who just solved a coding problem.

PROBLEM: ${request.problemDescription}
LANGUAGE: ${request.language}
USER'S ACCEPTED CODE:
${request.acceptedCode}

Generate an edge-case input or complexity trade-off question that tests their specific logic.
Focus on:
1. Edge cases they might have missed (empty input, single element, null values, etc.)
2. Complexity trade-offs related to their exact variable names
3. Make it specific to their code, not generic textbook questions

Format as JSON with keys: question, expectedConcept. The question should be answerable in 1-2 sentences.
Expected concept should be the hidden rubric (e.g., "edge case handling", "null safety", "O(1) vs O(n) trade-off")`;

    // In production: const result = await gemini.sendPrompt(prompt);
    // For Day 1, return mock
    return {
      challengeId: `boss-${Date.now()}`,
      question: "Edge-case input trap: What happens if you pass an empty array [] to your findMax function? How should it behave?",
      expectedConcept: "Edge case handling - should return a default value or throw an appropriate error",
      executedOn: "CLOUD_GEMINI"
    };
  }

  /**
   * Grade the Boss Round challenge answer
   */
  async gradeBossRoundAnswer(
    request: GradeBossRoundRequest
  ): Promise<GradeBossRoundResponse> {
    const prompt = `You are grading a developer's answer to a Boss Round challenge.

CHALLENGE QUESTION: ${request.question}
EXPECTED CONCEPT: ${request.expectedConcept}
USER'S ANSWER: "${request.userAnswer}"

Determine:
1. Verdict: "PROVEN" if the user's answer demonstrates understanding of the expected concept, "NOT_YET" otherwise
2. Feedback: 1-2 sentence explanation

Be strict but educational. Output strict JSON with keys: verdict, feedback`;

    // In production: call Gemini
    // For Day 1, return mock based on logic
    const lineMatched = request.expectedConcept.toLowerCase().includes(request.userAnswer.toLowerCase());
    const verdict: ChallengeVerdict = lineMatched ? "PROVEN" : "NOT_YET";
    const feedback = lineMatched
      ? "Correct! You demonstrated understanding of the expected concept."
      : "Review the concept and try again, focusing on the key idea.";

    return {
      verdict,
      feedback,
      executedOn: "CLOUD_GEMINI",
      latencyMs: 1500
    };
  }
}

// ============================================================================
// Adaptive Hints
// Powers the tracked "Hint" button using Firebase AI Logic
// ============================================================================

export class AdaptiveHintGenerator {
  private aiLogic: FirebaseAILogic;

  constructor() {
    this.aiLogic = new FirebaseAILogic();
  }

  /**
   * Generate an adaptive hint based on current code and hint level
   * Tries on-device first, falls back to cloud Gemini
   */
  async generateHint(
    request: AdaptiveHintRequest
  ): Promise<AdaptiveHintResponse> {
    if (!this.aiLogic.useCloudFallbackCheck()) {
      try {
        const onDeviceHint = this.generateOnDeviceHint(request);
        return {
          ...onDeviceHint,
          executedOn: "ON_DEVICE_NANO",
          latencyMs: 65
        };
      } catch {
        // Fall back to cloud
      }
    }

    return this.generateCloudHint(request);
  }

  private generateOnDeviceHint(
    request: AdaptiveHintRequest
  ): { hintText: string } {
    const { currentCode, hintLevel } = request;
    let hint: string;

    switch (hintLevel) {
      case 1:
        hint = "Remember: array indices start at 0. Make sure your loop condition accounts for this.";
        break;
      case 2:
        if (currentCode.includes('return true')) {
          hint = "Consider: does your function always return the expected value in every code path?";
        } else if (currentCode.includes('&&') || currentCode.includes('||')) {
          hint = "Review your logical operators. A flipped operator can change the entire flow.";
        } else {
          hint = "Keep examining your return statements and loop conditions.";
        }
        break;
      case 3:
        hint = "Hint: Look closely at your loop boundaries - are you comparing correctly?";
        break;
      default:
        hint = "Keep going! Review your logic step by step.";
    }

    return { hintText: hint };
  }

  private generateCloudHint(request: AdaptiveHintRequest): Promise<AdaptiveHintResponse> {
    return Promise.resolve({
      hintText: "Cloud hint: Review your loop boundaries - arrays are 0-indexed, so the last valid index is length-1.",
      executedOn: "CLOUD_GEMINI",
      latencyMs: 300
    });
  }
}
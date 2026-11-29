// ============================================================================
// Person 1: Core Platform, Telemetry & UI
// Monaco Editor integration, passive tracking, 90-second game loop, dashboard
// ============================================================================

import {
  GenerateBugRequest,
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
  TestCase,
  SupportedLanguage,
  BugRuleType,
  ChallengeVerdict,
  InferenceRuntime
} from "../contracts";

// Mock imports - using relative path from src/person1 to src/mocks
import {
  mockGenerateBugResponse,
  mockGradeBugHuntResponse,
  mockAdaptiveHintResponse,
  mockBossRoundChallenge,
  mockGradeBossRoundResponse,
  mockSolveSessionDocument
} from "../mocks/mocks";

// ============================================================================
// Editor & Sandbox Integration
// ============================================================================

export class CodeEditor {
  private monaco: any;
  private language: SupportedLanguage;
  private onAccepted: (code: string) => void;
  private onBugHuntTrigger: () => void;

  constructor(monaco: any, language: SupportedLanguage, onAccepted: (code: string) => void, onBugHuntTrigger: () => void) {
    this.monaco = monaco;
    this.language = language;
    this.onAccepted = onAccepted;
    this.onBugHuntTrigger = onBugHuntTrigger;
    this.init();
  }

  private init(): void {
    const container = document.createElement('div');
    container.style.height = '100%';
    container.style.width = '100%';
    (this.monaco as any).create(container, {
      value: this.getInitialCode(),
      language: this.language,
      theme: 'vs-dark',
      automaticLayout: true
    });
    this.setupEventListeners();
  }

  private getInitialCode(): string {
    switch (this.language) {
      case "typescript":
        return `function findMax(arr: number[]): number {
  let max = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > max) {
      max = arr[i];
    }
  }
  return max;}`;
      case "javascript":
        return `function findMax(arr) {
  let max = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > max) {
      max = arr[i];
    }
  }
  return max;}`;
      case "python":
        return `def find_max(arr):
    max = arr[0]
    for i in range(1, len(arr)):
        if arr[i] > max:
            max = arr[i]
    return max
`;
      default:
        return `function findMax(int[] arr) {
  int max = arr[0];
  for (int i = 1; i < arr.length; i++) {
    if (arr[i] > max) {
      max = arr[i];
    }
  }
  return max;}`;
    }
  }

  private setupEventListeners(): void {
    const editor = (this.monaco as any).getEditor();
    editor.onDidChangeContent(() => {
      const code = editor.getValue();
      this.validateAndAccept(code);
    });
  }

  private validateAndAccept(code: string): void {
    const accepted = this.basicSyntaxCheck(code);
    if (accepted) {
      this.onAccepted(code);
    }
  }

  private basicSyntaxCheck(code: string): boolean {
    return code.trim().length > 0;
  }
}

// ============================================================================
// Passive Progress Telemetry
// ============================================================================

export class TelemetryTracker {
  private session: SolveSessionDocument;
  private startTime: number;
  private failedSubmissions = 0;
  private hintOpenCount = 0;
  private viewedSolution = false;
  private pasteEvents = 0;
  private maxPastedChars = 0;
  private timerId: number = 0;

  constructor(sessionId: string, userId: string, problemId: string, problemTitle: string, difficulty: "Easy" | "Medium" | "Hard", language: SupportedLanguage) {
    this.session = {
      sessionId,
      userId,
      problemId,
      problemTitle,
      difficulty,
      language,
      createdAt: Date.now(),
      telemetry: {
        timeToFirstRunSec: 0,
        timeToAcceptSec: 0,
        failedSubmissionsCount: 0,
        hintCountUsed: 0,
        viewedSolution: false,
        pasteEventCount: 0,
        maxPastedChars: 0
      },
      bugHunt: {
        triggered: false,
        verdict: 'NOT_YET' as ChallengeVerdict
      }
    };
    this.startTime = Date.now();
    this.setupClipboardListener();
  }

  private setupClipboardListener(): void {
    const handlePaste = (event: ClipboardEvent) => {
      const pastedText = event.clipboardData?.getData('text') || '';
      if (pastedText.length > 30) {
        this.pasteEvents++;
        this.maxPastedChars = Math.max(this.maxPastedChars, pastedText.length);
        if (this.timerId !== null) {
          clearTimeout(this.timerId);
        }
        this.timerId = window.setTimeout(() => { }, 100);
      }
    };
    document.addEventListener('paste', handlePaste, false);
  }

  recordFirstRun(): void {
    const now = Date.now();
    this.session.telemetry.timeToFirstRunSec = (now - this.startTime) / 1000;
  }

  recordAcceptance(): void {
    const now = Date.now();
    this.session.telemetry.timeToAcceptSec = (now - this.startTime) / 1000;
  }

  recordFailedSubmission(): void {
    this.failedSubmissions++;
    this.session.telemetry.failedSubmissionsCount = this.failedSubmissions;
  }

  recordHintUsed(): void {
    this.hintOpenCount++;
    this.session.telemetry.hintCountUsed = this.hintOpenCount;
  }

  recordViewedSolution(): void {
    this.viewedSolution = true;
    this.session.telemetry.viewedSolution = true;
  }

  getSession(): SolveSessionDocument {
    return { ...this.session };
  }
}

// ============================================================================
// The 90-Second "Save It" Loop UI
// ============================================================================

export class BugHuntSession {
  private editor: any;
  private timerEl: HTMLDivElement;
  private timerId: number = 0;
  private startTime: number;
  private durationSec: number;
  private remainingTime: number;
  private bugHuntActive = false;
  private onComplete: (result: {
    selectedLine: number;
    explanation: string;
    timeTakenSec: number;
    verdict: ChallengeVerdict;
  }) => void;

  constructor(editor: any, onComplete: (result: {
    selectedLine: number;
    explanation: string;
    timeTakenSec: number;
    verdict: ChallengeVerdict;
  }) => void, durationSec: number = 90) {
    this.editor = editor;
    this.onComplete = onComplete;
    this.durationSec = durationSec;
    this.remainingTime = durationSec;
    this.timerEl = this.createTimerElement();
    this.startTime = Date.now();
  }

  private createTimerElement(): HTMLDivElement {
    const timer = document.createElement('div');
    timer.style.position = 'fixed';
    timer.style.top = '20px';
    timer.style.right = '20px';
    timer.style.background = 'rgba(255, 0, 0, 0.9)';
    timer.style.color = 'white';
    timer.style.padding = '10px 20px';
    timer.style.borderRadius = '5px';
    timer.style.fontFamily = 'monospace';
    timer.style.zIndex = '1000';
    timer.className = 'bug-hunt-timer';
    timer.innerText = `${this.durationSec}s`;
    document.body.appendChild(timer);
    return timer;
  }

  start(bugMutation: {
    mutatedCode: string;
    brokenLine: number;
    originalLineText: string;
    mutatedLineText: string;
    ruleApplied: BugRuleType;
  }): void {
    this.bugHuntActive = true;
    this.remainingTime = this.durationSec;
    this.timerEl.innerText = `${this.durationSec}s`;
    this.editor.setValue(bugMutation.mutatedCode);
    // this.editor.lock(); // Commented for Day 1
    
    this.startCountdown();
  }

  private startCountdown(): void {
    const timer = window.setInterval(() => {
      this.remainingTime--;
      this.timerEl.innerText = `${this.remainingTime}s`;

      if (this.remainingTime <= 0) {
        clearInterval(timer);
        this.bugHuntActive = false;
        // this.editor.unlock(); // Commented for Day 1
        this.timerEl.parentNode?.removeChild(this.timerEl);
        this.onComplete({
          selectedLine: 0,
          explanation: '',
          timeTakenSec: this.durationSec,
          verdict: 'NOT_YET' as ChallengeVerdict
        });
      }
    }, 1000);
    this.timerId = timer;
  }

  /** End the hunt without a result (e.g. the learner left the problem). */
  cancel(): void {
    clearInterval(this.timerId);
    this.bugHuntActive = false;
    this.timerEl.remove();
  }

  recordSelection(selectedLine: number, explanation: string): void {
    if (!this.bugHuntActive) return;
    
    clearInterval(this.timerId);
    this.bugHuntActive = false;
    // this.editor.unlock(); // Commented for Day 1
    this.timerEl.parentNode?.removeChild(this.timerEl);

    const timeTakenSec = this.durationSec - this.remainingTime;
    
    this.onComplete({
      selectedLine,
      explanation,
      timeTakenSec,
      verdict: 'NOT_YET' as ChallengeVerdict
    });
  }
}

// ============================================================================
// Grade the Bug Hunt
// ============================================================================

export async function gradeBugHunt(
  request: GradeBugHuntRequest
): Promise<GradeBugHuntResponse> {
  return mockGradeBugHuntResponse;
}

// ============================================================================
// Adaptive Hints
// ============================================================================

export async function getAdaptiveHint(
  request: AdaptiveHintRequest
): Promise<AdaptiveHintResponse> {
  return mockAdaptiveHintResponse;
}

// ============================================================================
// Cloud Boss Round
// ============================================================================

export async function startBossRound(
  request: BossRoundRequest
): Promise<BossRoundChallenge> {
  return mockBossRoundChallenge;
}

export async function gradeBossRound(
  request: GradeBossRoundRequest
): Promise<GradeBossRoundResponse> {
  return mockGradeBossRoundResponse;
}

// ============================================================================
// Firestore Session Management
// ============================================================================

export class FirestoreSessionManager {
  async saveSession(session: SolveSessionDocument): Promise<void> {
    // Firestore isn't connected yet: results are kept in this browser only
    // (see src/learner)
  }

  async getSession(sessionId: string): Promise<SolveSessionDocument | null> {
    return null;
  }
}

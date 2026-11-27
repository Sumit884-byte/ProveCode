// ============================================================================
// Main Application Entry Point
// Ties together all three developer tracks
// ============================================================================

// @ts-ignore
import * as monaco from 'monaco-editor';

// Person 1 imports
import {
  CodeEditor,
  TelemetryTracker,
  BugHuntSession,
  FirestoreSessionManager
} from "./person1";

// Person 3 imports
import {
  FirebaseAILogic,
  AdaptiveHintGenerator
} from "./person3";

// Shared types from contracts
import {
  SolveSessionDocument,
  SupportedLanguage,
  BugRuleType,
  ChallengeVerdict,
  InferenceRuntime,
  TestCase,
  GenerateBugRequest,
  GenerateBugResponse,
  GradeBugHuntRequest,
  GradeBugHuntResponse,
  AdaptiveHintRequest,
  BossRoundRequest,
  BossRoundChallenge,
  GradeBossRoundRequest,
  GradeBossRoundResponse
} from "./contracts";

// Mock objects from mocks directory
import {
  mockGenerateBugResponse,
  mockGradeBugHuntResponse,
  mockAdaptiveHintResponse,
  mockBossRoundChallenge,
  mockGradeBossRoundResponse,
  mockSolveSessionDocument
} from "./mocks/mocks";

// ============================================================================
// Initialize Firebase AI Logic
// ============================================================================
const aiLogic = new FirebaseAILogic();
const hintGenerator = new AdaptiveHintGenerator();

// ============================================================================
// Page Setup
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
  // Setup language selector
  setupLanguageSelector();
  
  // Setup problem selector
  setupProblemSelector();
  
  // Initialize Monaco Editor
  const editor = monaco.editor.create(document.getElementById('editor')!, {
    value: `function findMax(arr: number[]): number {
  let max = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > max) {
      max = arr[i];
    }
  }
  return max;`,
    language: "typescript",
    theme: "vs-dark",
    automaticLayout: true
  });

  // ============================================================================
  // Telemetry Setup
  // ============================================================================
  
  const problemId = "prob-001";
  const difficulty: "Easy" | "Medium" | "Hard" = "Medium";
  const language: SupportedLanguage = "typescript";
  const userId = "user-" + Math.floor(Math.random() * 1000);
  const sessionId = "session-" + Date.now();
  
  const telemetry = new TelemetryTracker(
    sessionId,
    userId,
    problemId,
    "Find Maximum in Array",
    difficulty,
    language
  );
  
  telemetry.recordFirstRun();
  
  // ============================================================================
  // Bug Injection Engine (Person 2)
  // ============================================================================
  
  const testCases: TestCase[] = [
    { id: "tc-1", input: "[1, 5, 3, 9, 2]", expectedOutput: "9" },
    { id: "tc-2", input: "[-3, -1, -7, -2]", expectedOutput: "-1" },
    { id: "tc-3", input: "[42]", expectedOutput: "42" }
  ];
  
  // ============================================================================
  // Accept Submission Workflow
  // ============================================================================
  
  const acceptButton = document.getElementById('acceptBtn')! as HTMLButtonElement;
  acceptButton.addEventListener('click', async () => {
    const code = editor.getValue();
    
    if (code.trim().length === 0) {
      alert("Please enter some code first.");
      return;
    }
    
    telemetry.recordAcceptance();
    
    // Generate bug using Person 2's engine (mocked for Day 1)
    const bugRequest: GenerateBugRequest = {
      sessionId,
      problemId,
      language,
      acceptedCode: code,
      testCases
    };
    
    const bugResponse = mockGenerateBugResponse;
    
    if (bugResponse.fallbackRequired) {
      console.log('Fallback required - triggering Boss Round');
      const bossRequest: BossRoundRequest = {
        sessionId,
        problemId,
        problemDescription: "Find Maximum in Array",
        language,
        acceptedCode: code
      };
      
      const bossChallenge = await aiLogic.generateBossRoundChallenge(bossRequest);
      showBossRound(bossChallenge, editor, sessionId, problemId, language);
      return;
    }
    
    // Start 90-second Bug Hunt loop
    showBugHunt(bugResponse.mutation!, editor, telemetry, sessionId, problemId, language);
  });
  
  // ============================================================================
  // Hint Button
  // ============================================================================
  
  const hintButton = document.getElementById('hintBtn')! as HTMLButtonElement;
  hintButton.addEventListener('click', async () => {
    telemetry.recordHintUsed();
    
    const hintRequest: AdaptiveHintRequest = {
      problemId,
      problemDescription: "Find Maximum in Array",
      language,
      currentCode: editor.getValue(),
      hintLevel: 1
    };
    
    const hintResponse = await hintGenerator.generateHint(hintRequest);
    showHint(hintResponse.hintText);
  });
  
  // ============================================================================
  // Firestore Session Management
  // ============================================================================
  
  const firestoreManager = new FirestoreSessionManager;
  
  // ============================================================================
  // UI Helper Functions
  // ============================================================================
  
  function setupLanguageSelector(): void {
    const langSelect = document.createElement('select');
    langSelect.innerHTML = `
      <option value="typescript">TypeScript</option>
      <option value="javascript">JavaScript</option>
      <option value="python">Python</option>
      <option value="java">Java</option>
      <option value="cpp">C++</option>
    `;
    langSelect.value = language;
    langSelect.addEventListener('change', (e) => {
      const newLang = (e.target as HTMLSelectElement).value as SupportedLanguage;
      console.log(`Language changed to: ${newLang}`);
    });
    document.body.appendChild(langSelect);
  }
  
  function setupProblemSelector(): void {
    const probSelect = document.createElement('select');
    probSelect.innerHTML = `
      <option value="prob-001">Find Maximum in Array</option>
      <option value="prob-002">Fibonacci Sequence</option>
      <option value="prob-003">Binary Search</option>
    `;
    probSelect.value = problemId;
    document.body.appendChild(probSelect);
  }
  
  function showBugHunt(mutation: any, editor: any, telemetry: any, sessionId: string, problemId: string, language: SupportedLanguage): void {
    // this.editor.disable(); // Commented for Day 1
    
    const bugHunt = new BugHuntSession(editor, (result) => {
      const gradeRequest: GradeBugHuntRequest = {
        sessionId,
        problemId,
        language,
        originalLineText: mutation.originalLineText,
        mutatedLineText: mutation.mutatedLineText,
        actualBrokenLine: mutation.brokenLine,
        userSelectedLine: result.selectedLine,
        userExplanation: result.explanation,
        timeRemainingSec: result.timeTakenSec
      };
      
      aiLogic.gradeBugHuntExplanation(gradeRequest).then((gradeResponse: GradeBugHuntResponse) => {
        showBugHuntResult(gradeResponse);
        
        const sessionDoc: SolveSessionDocument = {
          ...mockSolveSessionDocument,
          sessionId,
          bugHunt: {
            triggered: true,
            ruleApplied: mutation.ruleApplied,
            selectedLine: result.selectedLine,
            actualBrokenLine: mutation.brokenLine,
            userExplanation: result.explanation,
            timeTakenSec: result.timeTakenSec,
            verdict: gradeResponse.verdict,
            gradedBy: gradeResponse.executedOn
          }
        };
        
        firestoreManager.saveSession(sessionDoc);
        console.log('Session saved:', sessionDoc.sessionId);
      });
    });
    
    bugHunt.start(mutation);
  }
  
  function showBossRound(bossChallenge: BossRoundChallenge, editor: any, sessionId: string, problemId: string, language: SupportedLanguage): void {
    const confirmed = confirm(
      `Boss Round Challenge:\n\n${bossChallenge.question}\n\nYour answer will be evaluated for mastery credit.`
    );
    
    if (confirmed) {
      const userAnswer = prompt("Your answer:");
      if (userAnswer) {
        const gradeRequest: GradeBossRoundRequest = {
          challengeId: bossChallenge.challengeId,
          question: bossChallenge.question,
          expectedConcept: bossChallenge.expectedConcept,
          acceptedCode: editor.getValue(),
          userAnswer
        };
        
        aiLogic.gradeBossRoundAnswer(gradeRequest).then((gradeResponse: GradeBossRoundResponse) => {
          showBossRoundResult(gradeResponse);
        });
      }
    }
  }
  
  function showHint(hintText: string): void {
    const hintBox = document.createElement('div');
    hintBox.style.position = 'fixed';
    hintBox.style.bottom = '20px';
    hintBox.style.left = '20px';
    hintBox.style.background = 'rgba(0, 150, 255, 0.9)';
    hintBox.style.color = 'white';
    hintBox.style.padding = '15px 20px';
    hintBox.style.borderRadius = '5px';
    hintBox.style.zIndex = '1000';
    hintBox.style.maxWidth = '300px';
    hintBox.innerHTML = `<strong>Hint:</strong> ${hintText}`;
    document.body.appendChild(hintBox);
    
    setTimeout(() => hintBox?.remove(), 5000);
  }
  
  function showBugHuntResult(gradeResponse: GradeBugHuntResponse): void {
    const resultDiv = document.createElement('div');
    resultDiv.style.position = 'fixed';
    resultDiv.style.top = '50%';
    resultDiv.style.left = '50%';
    resultDiv.style.transform = 'translate(-50%, -50%)';
    resultDiv.style.background = gradeResponse.verdict === 'PROVEN' ? 'rgba(0, 200, 0, 0.9)' : 'rgba(255, 0, 0, 0.9)';
    resultDiv.style.color = 'white';
    resultDiv.style.padding = '30px 50px';
    resultDiv.style.borderRadius = '10px';
    resultDiv.style.zIndex = '2000';
    resultDiv.innerHTML = `
      <h2>${gradeResponse.verdict}!</h2>
      <p>${gradeResponse.feedback}</p>
      <p>Executed on: ${gradeResponse.executedOn}</p>
    `;
    document.body.appendChild(resultDiv);
    
    setTimeout(() => resultDiv?.remove(), 5000);
    
    // Re-enable editor
    // if (editor.enable) editor.enable();
    // if (editor.setOptions) editor.setOptions({ readOnly: false });
  }
  
  function showBossRoundResult(gradeResponse: GradeBossRoundResponse): void {
    const resultDiv = document.createElement('div');
    resultDiv.style.position = 'fixed';
    resultDiv.style.top = '50%';
    resultDiv.style.left = '50%';
    resultDiv.style.transform = 'translate(-50%, -50%)';
    resultDiv.style.background = gradeResponse.verdict === 'PROVEN' ? 'rgba(0, 200, 0, 0.9)' : 'rgba(255, 165, 0, 0.9)';
    resultDiv.style.color = 'white';
    resultDiv.style.padding = '30px 50px';
    resultDiv.style.borderRadius = '10px';
    resultDiv.style.zIndex = '2000';
    resultDiv.innerHTML = `
      <h2>${gradeResponse.verdict}!</h2>
      <p>${gradeResponse.feedback}</p>
    `;
    document.body.appendChild(resultDiv);
    
    setTimeout(() => resultDiv?.remove(), 5000);
  }
});

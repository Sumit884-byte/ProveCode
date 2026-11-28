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
  // Initialize Monaco Editor
  monaco.editor.defineTheme('provecode-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#262626',
      'editor.lineHighlightBackground': '#2f2f2f',
      'editorLineNumber.foreground': '#6b6b6b',
      'editorLineNumber.activeForeground': '#eff1f6',
      'editorGutter.background': '#262626'
    }
  });

  const starterCode = `function findMax(arr: number[]): number {
  let max = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > max) {
      max = arr[i];
    }
  }
  return max;
}`;

  const editor = monaco.editor.create(document.getElementById('editor')!, {
    value: starterCode,
    language: "typescript",
    theme: "provecode-dark",
    automaticLayout: true,
    fontSize: 14,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    padding: { top: 10 },
    renderLineHighlight: "line"
  });

  const cursorPos = document.getElementById('cursorPos');
  editor.onDidChangeCursorPosition((e: any) => {
    if (cursorPos) cursorPos.textContent = `Ln ${e.position.lineNumber}, Col ${e.position.column}`;
  });

  document.getElementById('resetBtn')?.addEventListener('click', () => {
    if (confirm("Reset the editor to the starter code?")) editor.setValue(starterCode);
  });

  // ============================================================================
  // Telemetry Setup
  // ============================================================================
  
  const problemId = "prob-001";
  const difficulty: "Easy" | "Medium" | "Hard" = "Medium";
  const language: SupportedLanguage = "typescript";
  const userId = "user-" + Math.floor(Math.random() * 1000);
  const sessionId = "session-" + Date.now();

  setupLanguageSelector();
  setupProblemSelector();
  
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

  setupProblemHeader();
  renderExamples(testCases);
  renderTestcases(testCases);
  setupTabs();
  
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
    (document.getElementById('langSlot') ?? document.body).appendChild(langSelect);
  }
  
  function setupProblemSelector(): void {
    const probSelect = document.createElement('select');
    probSelect.innerHTML = `
      <option value="prob-001">Find Maximum in Array</option>
      <option value="prob-002">Fibonacci Sequence</option>
      <option value="prob-003">Binary Search</option>
    `;
    probSelect.value = problemId;
    (document.getElementById('problemSlot') ?? document.body).appendChild(probSelect);
  }

  function setupProblemHeader(): void {
    const tag = document.getElementById('difficultyTag');
    if (tag) {
      tag.textContent = difficulty;
      tag.classList.add(`diff-${difficulty}`);
    }
    const avatar = document.getElementById('avatar');
    if (avatar) avatar.title = userId;
  }

  function el(tag: string, className?: string, text?: string): HTMLElement {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderExamples(cases: TestCase[]): void {
    const container = document.getElementById('examples');
    if (!container) return;
    cases.forEach((tc, i) => {
      container.appendChild(el('div', 'example-title', `Example ${i + 1}:`));
      const block = el('div', 'example');
      block.appendChild(el('b', undefined, 'Input: '));
      block.appendChild(document.createTextNode(`arr = ${tc.input}\n`));
      block.appendChild(el('b', undefined, 'Output: '));
      block.appendChild(document.createTextNode(tc.expectedOutput));
      container.appendChild(block);
    });
  }

  function renderTestcases(cases: TestCase[]): void {
    const chips = document.getElementById('caseChips');
    const detail = document.getElementById('caseDetail');
    if (!chips || !detail) return;
    const select = (index: number) => {
      Array.from(chips.children).forEach((c, i) => c.classList.toggle('active', i === index));
      detail.replaceChildren(
        el('div', 'tc-label', 'arr ='),
        el('code', 'tc-value', cases[index].input),
        el('div', 'tc-label', 'Expected ='),
        el('code', 'tc-value', cases[index].expectedOutput)
      );
    };
    cases.forEach((_, i) => {
      const chip = el('button', 'case-chip', `Case ${i + 1}`);
      chip.addEventListener('click', () => select(i));
      chips.appendChild(chip);
    });
    if (cases.length) select(0);
  }

  function activateTab(attr: 'tab' | 'ctab', name: string): void {
    const pageAttr = attr === 'tab' ? 'page' : 'cpage';
    document.querySelectorAll<HTMLElement>(`[data-${attr}]`).forEach(t =>
      t.classList.toggle('active', t.dataset[attr] === name));
    document.querySelectorAll<HTMLElement>(`[data-${pageAttr}]`).forEach(p => {
      p.hidden = p.dataset[pageAttr] !== name;
    });
  }

  function setupTabs(): void {
    document.querySelectorAll<HTMLElement>('[data-tab]').forEach(t =>
      t.addEventListener('click', () => activateTab('tab', t.dataset.tab!)));
    document.querySelectorAll<HTMLElement>('[data-ctab]').forEach(t =>
      t.addEventListener('click', () => activateTab('ctab', t.dataset.ctab!)));
  }

  function showResult(title: string, verdict: ChallengeVerdict, feedback: string, meta: string): void {
    const body = document.getElementById('resultBody');
    if (body) {
      body.replaceChildren(
        el('div', `result-verdict ${verdict}`, verdict === 'PROVEN' ? 'Proven' : 'Not Yet'),
        el('div', 'result-meta', `${title} · ${meta}`),
        el('div', 'result-feedback', feedback)
      );
    }
    activateTab('ctab', 'result');

    const list = document.getElementById('submissionList');
    if (list) {
      list.querySelector('.empty')?.remove();
      const item = el('div', 'hint-item');
      item.appendChild(el('div', 'hint-meta', `${new Date().toLocaleTimeString()} · ${title}`));
      item.appendChild(el('div', `result-verdict ${verdict}`, verdict === 'PROVEN' ? 'Proven' : 'Not Yet'));
      list.prepend(item);
    }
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
    const toast = el('div', 'toast', hintText);
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 5000);

    const list = document.getElementById('hintList');
    if (list) {
      list.querySelector('.empty')?.remove();
      const item = el('div', 'hint-item');
      item.appendChild(el('div', 'hint-meta', `Hint ${list.children.length + 1}`));
      item.appendChild(el('div', undefined, hintText));
      list.appendChild(item);
    }
  }
  
  function showBugHuntResult(gradeResponse: GradeBugHuntResponse): void {
    showResult('Bug Hunt', gradeResponse.verdict, gradeResponse.feedback, `Graded on ${gradeResponse.executedOn}`);
  }
  
  function showBossRoundResult(gradeResponse: GradeBossRoundResponse): void {
    showResult('Boss Round', gradeResponse.verdict, gradeResponse.feedback, 'Mastery check');
  }
});

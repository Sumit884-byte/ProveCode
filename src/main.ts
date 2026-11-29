// ============================================================================
// Main Application Entry Point
// Ties together all three developer tracks: owns the app state (current
// problem, language, telemetry), routing between the catalog and the
// workspace, and the Run / Submit / Hint flows. Rendering lives in
// workspace/ and catalog/, code execution in runner/.
// ============================================================================

// Styles first: same cascade position as the former inline <style>
import './styles/app.css';

// Workspace UI
import { addRunSubmitShortcuts, createEditor, setEditorLanguage } from "./workspace/editor";
import { LANGUAGE_LABELS, createLanguagePicker } from "./workspace/languagePicker";
import { ProblemDrawer } from "./workspace/problemDrawer";
import { ActiveProblem, DEMO_PROBLEM, DEMO_SLUG, DEMO_STARTER_CODE, fromLeetCode, paramNames, starterCode } from "./workspace/problem";
import {
  activateTab, renderDescription, renderLoadError, renderLoading, renderProblemHints,
  renderTestcases, resetProblemPanels, setHeader, setupTabs
} from "./workspace/problemView";
import { showHint, showNotice, showVerdict } from "./workspace/feedback";
import { applyBugHuntCopy, bugHuntSeconds } from "./workspace/bugHuntTime";
import { setupSplitters } from "./workspace/splitters";
import { revealPanel } from "./ui/dom";

// LeetCode problem source
import { ProblemSummary, fetchProblem, fetchRandomSlug } from "./leetcode/api";

// Code runner (Piston backend)
import { RunResult, runTests } from "./runner/run";
import { renderPending, renderRunResult } from "./runner/resultView";

// Catalog (home) page
import { CatalogPage } from "./catalog/catalogPage";

// Learner progress, identity and feature flags (Flagsmith)
import { onProgressChange, recordProgress } from "./learner/progress";
import { learnerId, learnerTraits } from "./learner/identity";
import { getList, initFlags, isEnabled, onFlagsChange, setTraits } from "./flags";

// Person 1 imports
import {
  TelemetryTracker,
  BugHuntSession,
  FirestoreSessionManager
} from "./person1";

// Person 2 imports
import { BugInjectionEngine } from "./person2";

// Person 3 imports
import {
  FirebaseAILogic,
  AdaptiveHintGenerator
} from "./person3";

// Shared types from contracts
import {
  SolveSessionDocument,
  SupportedLanguage,
  ChallengeVerdict,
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
  const editor = createEditor(document.getElementById('editor')!, DEMO_STARTER_CODE);

  document.getElementById('resetBtn')?.addEventListener('click', () => {
    if (confirm("Reset the editor to the starter code?")) editor.setValue(starterCode(problem, language));
  });

  // ============================================================================
  // State: the problem on screen, the language, the learner and telemetry
  // ============================================================================

  let problem: ActiveProblem = DEMO_PROBLEM;
  let language: SupportedLanguage = "typescript";
  let loadToken = 0;
  // Slug of the problem most recently asked for ('demo' for the demo), which
  // may still be loading while `problem` shows the previous one.
  let requestedSlug: string | null = null;
  const userId = learnerId();

  // Flags load in the background; anything they control reads them when used.
  // Routing waits for them (instant without Flagsmith, at most 1.5 s with it)
  // so kill switches like leetcode_catalog apply before the first request.
  const flagsReady = initFlags(userId, learnerTraits(language));
  onProgressChange(() => setTraits(learnerTraits(language)));
  onFlagsChange(applyBugHuntCopy);
  const sessionId = "session-" + Date.now();

  let telemetry = startTelemetry();

  function startTelemetry(): TelemetryTracker {
    const t = new TelemetryTracker(sessionId, userId, problem.id, problem.title, problem.difficulty, language);
    t.recordFirstRun();
    return t;
  }

  const firestoreManager = new FirestoreSessionManager;

  const drawer = new ProblemDrawer({
    demoTitle: DEMO_PROBLEM.title,
    onSelectDemo: () => showDemoProblem(),
    onSelect: (summary, index) => loadLeetCodeProblem(summary.slug, index, summary)
  });

  createLanguagePicker(document.getElementById('langSlot') ?? document.body, () => language, switchLanguage);
  setupProblemNavigation();
  setupTabs();
  setupSplitters();
  const avatar = document.getElementById('avatar');
  if (avatar) avatar.title = userId;

  // ============================================================================
  // Routing: no ?problem → catalog, ?problem=demo → demo, ?problem=<slug> → LeetCode
  // ============================================================================

  const catalog = new CatalogPage(document.getElementById('catalogView')!, {
    onOpenProblem: (slug, index, summary) => {
      history.pushState(null, '', `?problem=${encodeURIComponent(slug)}`);
      showWorkspace();
      loadLeetCodeProblem(slug, index, summary);
    },
    onOpenDemo: () => {
      history.pushState(null, '', `?problem=${DEMO_SLUG}`);
      showWorkspace();
      showDemoProblem();
    },
    libraryEnabled: () => isEnabled('leetcode_catalog')
  });

  // Flag: leetcode_catalog switches the LeetCode library (and every request
  // to it) off, leaving the built-in demo problem.
  function applyLibraryFlag(): void {
    const enabled = isEnabled('leetcode_catalog');
    for (const id of ['shuffleBtn', 'prevBtn', 'nextBtn']) {
      const btn = document.getElementById(id);
      if (btn) btn.hidden = !enabled;
    }
    catalog.refreshLibrary();
  }
  onFlagsChange(applyLibraryFlag);

  function showWorkspace(): void {
    document.body.classList.remove('view-catalog');
    window.scrollTo(0, 0);
  }

  function route(): void {
    const slug = new URLSearchParams(location.search).get('problem');
    if (!slug) {
      document.body.classList.add('view-catalog');
      document.title = 'Problems · ProveCode';
      catalog.show();
      applyBugHuntCopy();
      return;
    }
    showWorkspace();
    if (slug === requestedSlug) return; // already showing or loading it

    const shownSlug = problem.leetcode ? problem.leetcode.slug : (problem === DEMO_PROBLEM && requestedSlug ? DEMO_SLUG : null);
    if (slug === shownSlug) {
      // Back/forward to the problem still on screen while another one was
      // loading: cancel that load and restore the view, keeping the code.
      loadToken++;
      requestedSlug = slug;
      activateProblem(problem, true);
    } else if (slug === DEMO_SLUG) {
      showDemoProblem();
    } else if (!isEnabled('leetcode_catalog')) {
      history.replaceState(null, '', `?problem=${DEMO_SLUG}`);
      showDemoProblem();
      showNotice('LeetCode problems are unavailable right now, so here is the demo challenge instead.');
    } else {
      loadLeetCodeProblem(slug, -1);
    }
  }

  document.getElementById('homeLink')?.addEventListener('click', e => {
    e.preventDefault();
    history.pushState(null, '', location.pathname);
    route();
  });
  flagsReady.then(() => {
    window.addEventListener('popstate', route);
    applyLibraryFlag();
    route();
  });

  // ============================================================================
  // Run: execute the code against the example testcases
  // ============================================================================

  const runButton = document.getElementById('runBtn') as HTMLButtonElement;
  const acceptButton = document.getElementById('acceptBtn')! as HTMLButtonElement;
  let running = false;

  async function runCode(): Promise<RunResult | null> {
    if (running || !isEnabled('code_runner')) return null;
    running = true;
    runButton.disabled = true;
    runButton.classList.add('busy');
    const target = problem;
    const resultBody = document.getElementById('resultBody')!;
    renderPending(resultBody);
    activateTab('ctab', 'result');
    revealPanel('.console-panel');
    try {
      const result = await runTests(language, editor.getValue(), target.meta, target.caseArgs, target.testCases,
        { allowedLanguages: getList('runnable_languages') });
      if (problem === target) renderRunResult(resultBody, result, paramNames(target), target.caseArgs);
      return result;
    } finally {
      running = false;
      runButton.disabled = false;
      runButton.classList.remove('busy');
    }
  }

  runButton.addEventListener('click', () => { runCode(); });

  // Flag: code_runner hides Run when the runner is switched off
  const applyRunnerFlag = () => { runButton.hidden = !isEnabled('code_runner'); };
  applyRunnerFlag();
  onFlagsChange(applyRunnerFlag);

  addRunSubmitShortcuts(editor, () => runButton.click(), () => acceptButton.click());

  // ============================================================================
  // Accept Submission Workflow
  // ============================================================================

  acceptButton.addEventListener('click', async () => {
    const code = editor.getValue();

    if (code.trim().length === 0) {
      alert("Please enter some code first.");
      return;
    }
    if (acceptButton.disabled) return;

    // Track progress for the problem as it was when submitted, even if the
    // learner switches problems before grading finishes.
    const progressKey = problem.leetcode ? problem.leetcode.slug : '__demo__';
    const progressTitle = problem.title;
    const progressDifficulty = problem.difficulty;
    recordProgress(progressKey, progressTitle, progressDifficulty, 'attempted');
    const onVerdict = (verdict: ChallengeVerdict) => {
      if (verdict === 'PROVEN') recordProgress(progressKey, progressTitle, progressDifficulty, 'proven');
    };

    // Only accepted code goes on to the Bug Hunt, so run the tests first
    // (unless the code_runner flag has the runner switched off).
    const target = problem;
    if (isEnabled('code_runner')) {
      acceptButton.disabled = true;
      let testRun: RunResult | null;
      try {
        testRun = await runCode();
      } finally {
        acceptButton.disabled = false;
      }
      if (!testRun || problem !== target) return; // already running, or problem switched
      if (testRun.verdict !== 'Accepted') {
        if (testRun.verdict !== 'Not Supported' && testRun.verdict !== 'Runner Unavailable') return;
        showNotice(`Tests weren't run: ${testRun.message} Continuing to the Bug Hunt anyway.`);
      }
    }

    telemetry.recordAcceptance();

    // Generate bug using Person 2's engine. The built-in demo keeps the
    // Day 1 mock; LeetCode problems run the real engine on the user's code.
    const bugRequest: GenerateBugRequest = {
      sessionId,
      problemId: problem.id,
      language,
      acceptedCode: code,
      testCases: problem.testCases
    };

    let bugResponse: GenerateBugResponse = mockGenerateBugResponse;
    if (problem.leetcode) {
      try {
        bugResponse = await new BugInjectionEngine(language, bugRequest.testCases)
          .generateBug(code, sessionId, problem.id);
      } catch (err) {
        console.warn('Bug injection failed, falling back to Boss Round', err);
        bugResponse = { success: false, fallbackRequired: true };
      }
    }

    // The engine only simulates whether its mutation breaks a test. When the
    // runner is available, check for real: a mutant that still passes (or no
    // longer compiles) isn't a fair logic bug to hunt, so use the Boss Round.
    if (target.leetcode && bugResponse.mutation && isEnabled('code_runner') && isEnabled('verify_mutations')) {
      const mutant = await runTests(language, bugResponse.mutation.mutatedCode, target.meta, target.caseArgs, target.testCases,
        { allowedLanguages: getList('runnable_languages') });
      const breaksATest = mutant.verdict === 'Wrong Answer' || mutant.verdict === 'Runtime Error' || mutant.verdict === 'Time Limit Exceeded';
      const unverifiable = mutant.verdict === 'Not Supported' || mutant.verdict === 'Runner Unavailable';
      if (!breaksATest && !unverifiable) {
        console.log(`Mutation ${bugResponse.mutation.ruleApplied} gives ${mutant.verdict}, not a failing test; using the Boss Round`);
        bugResponse = { success: true, fallbackRequired: true };
      }
      if (problem !== target) return;
    }

    if (bugResponse.fallbackRequired || !bugResponse.mutation) {
      console.log('Fallback required - triggering Boss Round');
      const bossRequest: BossRoundRequest = {
        sessionId,
        problemId: problem.id,
        problemDescription: problem.description,
        language,
        acceptedCode: code
      };

      const bossChallenge = await aiLogic.generateBossRoundChallenge(bossRequest);
      showBossRound(bossChallenge, editor, onVerdict);
      return;
    }

    // Start the Bug Hunt loop (bring the code into view in the stacked layout)
    revealPanel('.code-panel');
    showBugHunt(bugResponse.mutation, editor, sessionId, problem.id, language, onVerdict);
  });

  // ============================================================================
  // Hint Button
  // ============================================================================

  const hintButton = document.getElementById('hintBtn')! as HTMLButtonElement;
  hintButton.addEventListener('click', async () => {
    telemetry.recordHintUsed();

    const hintRequest: AdaptiveHintRequest = {
      problemId: problem.id,
      problemDescription: problem.description,
      language,
      currentCode: editor.getValue(),
      hintLevel: 1
    };

    const hintResponse = await hintGenerator.generateHint(hintRequest);
    showHint(hintResponse.hintText);
  });

  // ============================================================================
  // Language and problem switching
  // ============================================================================

  /** Language picked in the menu; false if the learner keeps their code instead. */
  function switchLanguage(newLang: SupportedLanguage): boolean {
    const current = editor.getValue();
    const untouched = current.trim() === '' || current === starterCode(problem, language);
    if (!untouched && !confirm(`Switch to ${LANGUAGE_LABELS[newLang]}? Your ${LANGUAGE_LABELS[language]} code will be replaced with the ${LANGUAGE_LABELS[newLang]} starter code.`)) return false;
    language = newLang;
    setTraits(learnerTraits(newLang));
    setEditorLanguage(editor, newLang);
    editor.setValue(starterCode(problem, newLang));
    return true;
  }

  function setupProblemNavigation(): void {
    const btn = document.createElement('button');
    btn.className = 'nav-btn problem-btn';
    btn.id = 'problemListBtn';
    btn.title = 'Open problem list';
    const label = document.createElement('span');
    label.textContent = 'Problem List';
    btn.appendChild(label);
    btn.addEventListener('click', () => {
      if (isEnabled('leetcode_catalog')) drawer.open();
      else document.getElementById('homeLink')?.click();
    });
    (document.getElementById('problemSlot') ?? document.body).appendChild(btn);

    document.getElementById('prevBtn')?.addEventListener('click', () => stepProblem(-1));
    document.getElementById('nextBtn')?.addEventListener('click', () => stepProblem(1));
    document.getElementById('shuffleBtn')?.addEventListener('click', async () => {
      try {
        const slug = await fetchRandomSlug();
        history.pushState(null, '', `?problem=${encodeURIComponent(slug)}`);
        loadLeetCodeProblem(slug, -1);
      } catch (err) {
        showNotice(`Couldn't pick a random problem: ${(err as Error).message}`);
      }
    });
  }

  async function stepProblem(delta: number): Promise<void> {
    if (delta < 0 && problem.listIndex === 0) return showDemoProblem();
    if (delta < 0 && problem.listIndex < 0) return;
    try {
      const next = await drawer.neighbor(problem.listIndex, delta);
      if (next) loadLeetCodeProblem(next.problem.slug, next.index, next.problem);
    } catch (err) {
      showNotice(`Couldn't load the ${delta > 0 ? 'next' : 'previous'} problem: ${(err as Error).message}`);
    }
  }

  function setProblemUrl(slug: string | null): void {
    const url = new URL(location.href);
    url.searchParams.set('problem', slug ?? DEMO_SLUG);
    history.replaceState(null, '', url);
  }

  /** Show a fully loaded problem: description, hints, testcases, editor. */
  function activateProblem(next: ActiveProblem, keepEditor = false): void {
    problem = next;
    if (!keepEditor) telemetry = startTelemetry();
    const detail = next.leetcode;

    setHeader(
      detail ? `${detail.frontendId}. ${detail.title}` : next.title,
      next.difficulty,
      detail ? detail.tags : ['Arrays', 'Iteration'],
      detail ? detail.url : null
    );
    renderDescription(next);
    if (!detail) applyBugHuntCopy();

    renderProblemHints(detail ? detail.hints : []);
    resetProblemPanels();
    renderTestcases(next.testCases, !!detail);
    activateTab('tab', 'description');
    activateTab('ctab', 'testcase');

    if (!keepEditor) editor.setValue(starterCode(next, language));
    setProblemUrl(detail ? detail.slug : null);
    drawer.setActive(detail ? detail.slug : null);
  }

  function showDemoProblem(): void {
    loadToken++;
    requestedSlug = DEMO_SLUG;
    activateProblem(DEMO_PROBLEM);
  }

  async function loadLeetCodeProblem(slug: string, listIndex: number, summary?: ProblemSummary): Promise<void> {
    const token = ++loadToken;
    requestedSlug = slug;
    setHeader(summary ? `${summary.frontendId}. ${summary.title}` : 'Loading…', summary?.difficulty ?? null, summary?.tags ?? [], null);
    renderLoading();
    activateTab('tab', 'description');

    try {
      const detail = await fetchProblem(slug);
      if (token !== loadToken) return; // a newer selection won
      activateProblem(fromLeetCode(detail, listIndex));
    } catch (err) {
      if (token !== loadToken) return;
      setHeader("Couldn't load problem", null, [], null);
      renderLoadError((err as Error).message, () => loadLeetCodeProblem(slug, listIndex, summary), () => showDemoProblem());
    }
  }

  // ============================================================================
  // Bug Hunt and Boss Round
  // ============================================================================

  function showBugHunt(mutation: any, editor: any, sessionId: string, problemId: string, language: SupportedLanguage, onVerdict?: (verdict: ChallengeVerdict) => void): void {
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
        showVerdict('Bug Hunt', gradeResponse.verdict, gradeResponse.feedback, `Graded on ${gradeResponse.executedOn}`);
        onVerdict?.(gradeResponse.verdict);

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
    }, bugHuntSeconds());

    bugHunt.start(mutation);
  }

  function showBossRound(bossChallenge: BossRoundChallenge, editor: any, onVerdict?: (verdict: ChallengeVerdict) => void): void {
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
          showVerdict('Boss Round', gradeResponse.verdict, gradeResponse.feedback, 'Mastery check');
          onVerdict?.(gradeResponse.verdict);
        });
      }
    }
  }
});

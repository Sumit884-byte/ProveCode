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
import { ActiveProblem, DEMO_PROBLEM, DEMO_SLUG, DEMO_STARTER_CODE, fromLeetCode, paramNames, starterCode, storageKey } from "./workspace/problem";
import {
  activateTab, clearProblemPanels, renderDescription, renderLoadError, renderLoading, renderProblemHints,
  resetProblemPanels, setHeader, setupTabs
} from "./workspace/problemView";
import { announce, showHint, showNotice, showVerdict } from "./workspace/feedback";
import { TestcasePanel } from "./workspace/testcases";
import { renderSubmissions } from "./workspace/submissions";
import { applyBugHuntCopy, bugHuntSeconds } from "./workspace/bugHuntTime";
import { setupSplitters } from "./workspace/splitters";
import { revealPanel } from "./ui/dom";
import { closeMenu } from "./ui/menu";

// LeetCode problem source
import { ProblemSummary, fetchProblem, fetchRandomSlug } from "./leetcode/api";

// Code runner (Piston backend)
import { RunResult, runTests } from "./runner/run";
import { unsupportedReason } from "./runner/harness";
import { renderPending, renderRunResult } from "./runner/resultView";

// Catalog (home) page
import { CatalogPage } from "./catalog/catalogPage";

// Learner progress, identity and feature flags (Flagsmith)
import { onProgressChange, recordProgress } from "./learner/progress";
import { loadDraft, loadLanguage, saveDraft, saveLanguage } from "./learner/drafts";
import { Submission, loadSubmissions, recordSubmission } from "./learner/submissions";
import { learnerId, learnerTraits } from "./learner/identity";
import { getList, initFlags, isEnabled, onFlagsChange, setTraits } from "./flags";

// Person 1 imports
import {
  TelemetryTracker,
  BugHuntSession,
  FirestoreSessionManager
} from "./person1";

// Person 2 imports
import { BugInjectionEngine, MutationVerifier } from "./person2";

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
    if (confirm("Reset the editor to the starter code?")) {
      saveDraft(storageKey(problem), language, null);
      showCode();
    }
  });

  // ============================================================================
  // State: the problem on screen, the language, the learner and telemetry
  // ============================================================================

  let problem: ActiveProblem = DEMO_PROBLEM;
  const savedLanguage = loadLanguage();
  let language: SupportedLanguage = savedLanguage && Object.keys(LANGUAGE_LABELS).includes(savedLanguage)
    ? savedLanguage as SupportedLanguage : "typescript";
  setEditorLanguage(editor, language);
  let loadToken = 0;
  // Slug of the problem most recently asked for ('demo' for the demo), which
  // may still be loading while `problem` shows the previous one.
  let requestedSlug: string | null = null;
  // False while a problem loads or after it fails to: `problem` is then not
  // what's on screen, so nothing may run against it.
  let loaded = false;
  let running = false;
  let submitting = false;
  let hunt: BugHuntSession | null = null;
  let huntCode = ''; // the learner's own code, put back when the hunt ends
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

  // Drafts are saved on every edit the learner makes, but never while a
  // problem loads or the editor shows injected bugs.
  let settingCode = false;
  const saveState = document.getElementById('saveState')!;

  function setEditorCode(code: string): void {
    settingCode = true;
    try {
      editor.setValue(code);
    } finally {
      settingCode = false;
    }
  }

  /** Show the learner's draft for this problem and language, or the starter code. */
  function showCode(): void {
    const draft = loadDraft(storageKey(problem), language);
    setEditorCode(draft ?? starterCode(problem, language));
    saveState.textContent = draft === null ? '' : 'Saved in this browser';
    updateCodeNote();
  }

  editor.onDidChangeModelContent(() => {
    if (settingCode || !loaded || hunt) return;
    const code = editor.getValue();
    const saved = saveDraft(storageKey(problem), language, code === starterCode(problem, language) ? null : code);
    saveState.textContent = saved ? 'Saved in this browser' : "Couldn't save your code in this browser";
  });

  /** Submissions tab for the problem on screen. */
  function showSubmissions(): void {
    renderSubmissions(loadSubmissions(storageKey(problem)), submission => {
      if (!loaded || submitting || hunt) {
        showNotice('You can restore code once the current submission or Bug Hunt is over.');
        return;
      }
      const current = loadDraft(storageKey(problem), submission.language);
      if (current !== null && current !== submission.code
        && !confirm(`Replace your current ${LANGUAGE_LABELS[submission.language]} code with this submission?`)) return;
      saveDraft(storageKey(problem), submission.language, submission.code);
      switchLanguage(submission.language);
      document.querySelector('#langBtn span')!.textContent = LANGUAGE_LABELS[submission.language];
      revealPanel('.code-panel');
    });
  }

  /** Say up front when this problem can't be run in this language. */
  function updateCodeNote(): void {
    const note = document.getElementById('codeNote')!;
    const reason = loaded && isEnabled('code_runner')
      ? unsupportedReason(language, problem.meta, getList('runnable_languages')) : null;
    note.textContent = reason ?? '';
    note.hidden = !reason;
  }
  onFlagsChange(updateCodeNote);

  /** Enable only what makes sense right now; the code is locked while it's being judged or hunted. */
  function updateControls(): void {
    const locked = !loaded || submitting || hunt !== null;
    const disable = (id: string, off: boolean) => {
      const button = document.getElementById(id) as HTMLButtonElement | null;
      if (button) button.disabled = off;
    };
    disable('runBtn', !loaded || running || submitting);
    disable('acceptBtn', locked || running);
    disable('hintBtn', !loaded);
    disable('resetBtn', locked);
    disable('langBtn', locked);
    editor.updateOptions({ readOnly: locked });
  }

  /** Stop the Bug Hunt, if any, and give the learner their own code back. */
  function endHunt(): void {
    if (!hunt) return;
    hunt.cancel();
    setEditorCode(huntCode);
    hunt = null;
    updateControls();
  }

  /** endHunt for when the learner leaves the problem mid-hunt. */
  function abandonHunt(): void {
    if (!hunt) return;
    endHunt();
    showNotice('The Bug Hunt ended because you left the problem. Submit again to retry.');
  }

  const firestoreManager = new FirestoreSessionManager;

  const testcases = new TestcasePanel();

  const drawer = new ProblemDrawer({
    demoTitle: DEMO_PROBLEM.title,
    onSelectDemo: () => openProblem(DEMO_SLUG),
    onSelect: (summary, index) => openProblem(summary.slug, index, summary)
  });

  createLanguagePicker(document.getElementById('langSlot') ?? document.body, () => language, switchLanguage);
  setupProblemNavigation();
  setupTabs();
  setupSplitters();
  updateControls();
  const avatar = document.getElementById('avatar');
  if (avatar) avatar.title = userId;

  // ============================================================================
  // Routing: no ?problem → catalog, ?problem=demo → demo, ?problem=<slug> → LeetCode
  // ============================================================================

  const catalog = new CatalogPage(document.getElementById('catalogView')!, {
    onOpenProblem: openProblem,
    onOpenDemo: () => openProblem(DEMO_SLUG),
    libraryEnabled: () => isEnabled('leetcode_catalog'),
    demoButtonEnabled: () => isEnabled('show_demo_button')
  });

  // Flag: leetcode_catalog switches the LeetCode library (and every request
  // to it) off, leaving the built-in demo problem.
  function applyLibraryFlag(): void {
    const enabled = isEnabled('leetcode_catalog');
    for (const id of ['shuffleBtn', 'prevBtn', 'nextBtn']) {
      const btn = document.getElementById(id);
      if (btn) btn.hidden = !enabled;
    }
    catalog.applyFlags();
  }
  onFlagsChange(applyLibraryFlag);

  function showWorkspace(): void {
    document.body.classList.remove('view-catalog');
    document.title = `${document.getElementById('problemTitle')!.textContent} · ProveCode`;
    window.scrollTo(0, 0);
  }

  // Changes with every navigation, so slow lookups (random, next) can tell
  // that the learner has since gone somewhere else.
  let navigation = 0;

  /** Open a problem as a new history entry, so Back returns to where the learner was. */
  function openProblem(slug: string, listIndex = -1, summary?: ProblemSummary): void {
    navigation++;
    closeMenu();
    const search = `?problem=${encodeURIComponent(slug)}`;
    if (location.search !== search) history.pushState(null, '', search);
    showWorkspace();
    if (slug === requestedSlug && loaded) {
      if (listIndex >= 0) problem.listIndex = listIndex;
    } else if (slug === DEMO_SLUG) {
      showDemoProblem();
    } else {
      loadLeetCodeProblem(slug, listIndex, summary);
    }
  }

  function route(): void {
    navigation++;
    drawer.close();
    closeMenu();
    const slug = new URLSearchParams(location.search).get('problem');
    if (!slug) {
      abandonHunt();
      if (!loaded) {
        // Drop an unfinished (or failed) load, so it can't take over the
        // catalog's URL and opening the problem again retries it
        loadToken++;
        requestedSlug = null;
      }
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
      // loading: cancel that load and restore the view.
      loadToken++;
      requestedSlug = slug;
      activateProblem(problem, false);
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

  /** Whether this problem is still the one on screen (async work may outlive it). */
  function isShowing(target: ActiveProblem): boolean {
    return loaded && problem === target && !document.body.classList.contains('view-catalog');
  }

  /** @param withCustom also run the learner's own testcases (Run, not Submit) */
  async function runCode(withCustom = false): Promise<RunResult | null> {
    if (running || !loaded || !isEnabled('code_runner')) return null;
    const custom = withCustom ? testcases.casesToRun() : null;
    if (withCustom && !custom) return null; // an invalid custom case is now shown
    const { testCases, caseArgs, labels } = custom ?? { testCases: problem.testCases, caseArgs: problem.caseArgs, labels: [] };
    running = true;
    updateControls();
    runButton.classList.add('busy');
    const target = problem;
    const resultBody = document.getElementById('resultBody')!;
    renderPending(resultBody);
    activateTab('ctab', 'result');
    revealPanel('.console-panel');
    try {
      const result = await runTests(language, editor.getValue(), target.meta, caseArgs, testCases,
        { allowedLanguages: getList('runnable_languages') });
      if (isShowing(target)) {
        renderRunResult(resultBody, result, paramNames(target), caseArgs, labels);
        announce(`Test result: ${result.verdict}`);
      }
      return result;
    } catch (err) {
      const failed: RunResult = { verdict: 'Runner Unavailable', cases: [], message: `The run couldn't finish: ${(err as Error).message}`, runtimeMs: null };
      if (isShowing(target)) {
        renderRunResult(resultBody, failed, paramNames(target), caseArgs, labels);
        announce(`Test result: ${failed.verdict}`);
      }
      return failed;
    } finally {
      running = false;
      runButton.classList.remove('busy');
      updateControls();
    }
  }

  runButton.addEventListener('click', () => { runCode(true); });

  // Flag: code_runner hides Run when the runner is switched off
  const applyRunnerFlag = () => { runButton.hidden = !isEnabled('code_runner'); };
  applyRunnerFlag();
  onFlagsChange(applyRunnerFlag);

  addRunSubmitShortcuts(editor, () => runButton.click(), () => acceptButton.click());

  // ============================================================================
  // Accept Submission Workflow
  // ============================================================================

  acceptButton.addEventListener('click', async () => {
    if (!loaded || running || submitting || hunt) return;
    if (editor.getValue().trim().length === 0) {
      showNotice('Write some code before submitting.');
      return;
    }
    submitting = true;
    updateControls();
    try {
      await submitCode();
    } finally {
      submitting = false;
      updateControls();
    }
  });

  async function submitCode(): Promise<void> {
    const code = editor.getValue();

    // Track progress for the problem as it was when submitted, even if the
    // learner switches problems before grading finishes.
    const progressKey = storageKey(problem);
    const progressTitle = problem.title;
    const progressDifficulty = problem.difficulty;
    const target = problem;
    const submitted = { language, code };
    const record = (kind: string, verdict: string, passed: boolean) => {
      const entry: Submission = { at: Date.now(), kind, verdict, passed, ...submitted };
      if (!recordSubmission(progressKey, entry)) showNotice("This submission couldn't be saved in this browser.");
      if (isShowing(target)) showSubmissions();
    };
    const onVerdict = (kind: string) => (verdict: ChallengeVerdict) => {
      record(kind, verdict === 'PROVEN' ? 'Proven' : 'Not Yet', verdict === 'PROVEN');
      if (verdict === 'PROVEN') recordProgress(progressKey, progressTitle, progressDifficulty, 'proven');
    };

    // Only accepted code goes on to the Bug Hunt, so run the tests first
    // (unless the code_runner flag has the runner switched off).
    if (isEnabled('code_runner')) {
      const testRun = await runCode();
      if (!testRun) return;
      // Code that couldn't be judged isn't an attempt, and never counts as accepted
      if (testRun.verdict === 'Not Supported' || testRun.verdict === 'Runner Unavailable' || testRun.verdict === 'Finished') {
        if (isShowing(target)) showNotice("Your code wasn't submitted because it couldn't be tested.");
        return;
      }
      recordProgress(progressKey, progressTitle, progressDifficulty, 'attempted');
      record('Tests', testRun.verdict, testRun.verdict === 'Accepted');
      if (testRun.verdict !== 'Accepted') telemetry.recordFailedSubmission();
      if (testRun.verdict !== 'Accepted' || !isShowing(target)) return;
    } else {
      recordProgress(progressKey, progressTitle, progressDifficulty, 'attempted');
    }

    telemetry.recordAcceptance();

    // Inject a bug into the learner's own code with Person 2's engine. With
    // the runner available, each candidate is really run and only used if it
    // breaks a test; if none does, it's a Boss Round.
    const bugRequest: GenerateBugRequest = {
      sessionId,
      problemId: problem.id,
      language,
      acceptedCode: code,
      testCases: problem.testCases
    };

    const verifier: MutationVerifier | undefined = isEnabled('code_runner') && isEnabled('verify_mutations')
      ? async mutatedCode => {
          const mutant = await runTests(bugRequest.language, mutatedCode, target.meta, target.caseArgs, target.testCases,
            { allowedLanguages: getList('runnable_languages') });
          const breaksATest = mutant.verdict === 'Wrong Answer' || mutant.verdict === 'Runtime Error' || mutant.verdict === 'Time Limit Exceeded';
          const failed = mutant.cases.find(c => c.passed === false);
          return {
            allPassed: !breaksATest,
            failingTestCase: breaksATest
              ? { input: failed?.input ?? '', expectedOutput: failed?.expected ?? '', actualOutput: failed?.output ?? mutant.verdict }
              : null
          };
        }
      : undefined;

    let bugResponse: GenerateBugResponse;
    try {
      bugResponse = await new BugInjectionEngine(bugRequest.language, bugRequest.testCases, verifier)
        .generateBug(code, sessionId, bugRequest.problemId);
    } catch (err) {
      console.warn('Bug injection failed, falling back to Boss Round', err);
      bugResponse = { success: false, fallbackRequired: true };
    }
    if (!isShowing(target)) return;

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
      if (!isShowing(target)) return;
      showBossRound(bossChallenge, editor, onVerdict('Boss Round'));
      return;
    }

    // Start the Bug Hunt loop (bring the code into view in the stacked layout)
    revealPanel('.code-panel');
    showBugHunt(bugResponse.mutation, editor, sessionId, problem.id, language, onVerdict('Bug Hunt'));
  }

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

  /** Language picked in the menu. Each language keeps its own draft. */
  function switchLanguage(newLang: SupportedLanguage): boolean {
    if (!loaded || submitting || hunt) return false;
    language = newLang;
    saveLanguage(newLang);
    setTraits(learnerTraits(newLang));
    setEditorLanguage(editor, newLang);
    showCode();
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
      const from = navigation;
      try {
        const slug = await fetchRandomSlug();
        if (from === navigation) openProblem(slug);
      } catch (err) {
        showNotice(`Couldn't pick a random problem: ${(err as Error).message}`);
      }
    });
  }

  async function stepProblem(delta: number): Promise<void> {
    if (delta < 0 && problem.listIndex === 0) return openProblem(DEMO_SLUG);
    if (delta < 0 && problem.listIndex < 0) return;
    const from = navigation;
    try {
      const next = await drawer.neighbor(problem.listIndex, delta);
      if (next && from === navigation) openProblem(next.problem.slug, next.index, next.problem);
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
  function activateProblem(next: ActiveProblem, newAttempt = true): void {
    problem = next;
    loaded = true;
    if (newAttempt) telemetry = startTelemetry();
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
    showSubmissions();
    testcases.show(next);
    activateTab('tab', 'description');
    activateTab('ctab', 'testcase');

    showCode();
    setProblemUrl(detail ? detail.slug : null);
    drawer.setActive(detail ? detail.slug : null);
    updateControls();
  }

  function showDemoProblem(): void {
    abandonHunt();
    loadToken++;
    requestedSlug = DEMO_SLUG;
    activateProblem(DEMO_PROBLEM);
  }

  async function loadLeetCodeProblem(slug: string, listIndex: number, summary?: ProblemSummary): Promise<void> {
    abandonHunt();
    const token = ++loadToken;
    requestedSlug = slug;
    loaded = false;
    updateControls();
    clearProblemPanels();
    setEditorCode('');
    saveState.textContent = '';
    updateCodeNote();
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
      renderLoadError((err as Error).message, () => loadLeetCodeProblem(slug, listIndex, summary), () => openProblem(DEMO_SLUG));
    }
  }

  // ============================================================================
  // Bug Hunt and Boss Round
  // ============================================================================

  function showBugHunt(mutation: any, editor: any, sessionId: string, problemId: string, language: SupportedLanguage, onVerdict?: (verdict: ChallengeVerdict) => void): void {
    const target = problem;
    huntCode = editor.getValue();
    const bugHunt = new BugHuntSession(editor, (result) => {
      endHunt();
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
        if (isShowing(target)) showVerdict('Bug Hunt', gradeResponse.verdict, gradeResponse.feedback, `Graded on ${gradeResponse.executedOn}`);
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

    hunt = bugHunt; // before start(), so the injected bug isn't saved as a draft
    bugHunt.start(mutation);
    updateControls();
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

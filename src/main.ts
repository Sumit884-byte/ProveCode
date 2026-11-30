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
import { RUNTIME_LABELS, announce, showHint, showNotice, showVerdict } from "./workspace/feedback";
import { trackEffort } from "./workspace/effortTracker";
import { TestcasePanel } from "./workspace/testcases";
import { renderSubmissions } from "./workspace/submissions";
import { applyBugHuntCopy, bugHuntSeconds } from "./workspace/bugHuntTime";
import { aiConfigured, aiSetting } from "./ai/hybrid";
import { setupAiPanel } from "./workspace/aiPanel";
import { resetViews, setupViews, showView } from "./workspace/views";
import { setupSplitters } from "./workspace/splitters";
import { closeMenu } from "./ui/menu";

// LeetCode problem source
import { ProblemSummary, fetchProblem, fetchRandomSlug } from "./leetcode/api";

// Code runner (Piston backend)
import { RunResult, runTests } from "./runner/run";
import { unsupportedReason } from "./runner/harness";
import { LocalRunScope, renderPending, renderRunResult, runVerdictLabel } from "./runner/resultView";
import { SubmissionCases, submissionCases } from "./verification/registry";

// Catalog (home) page
import { DashboardPage } from "./analytics/dashboardPage";
import { CatalogPage } from "./catalog/catalogPage";

// Learner progress, identity and feature flags (Flagsmith)
import { onProgressChange, recordProgress } from "./learner/progress";
import { loadDraft, loadLanguage, saveDraft, saveLanguage } from "./learner/drafts";
import { Submission, loadSubmissions, recordSubmission } from "./learner/submissions";
import { addAttempt, loadEffort, saveEffort, updateAttempt } from "./learner/attempts";
import { mountAccount, getClerkInstance } from "./auth/clerk";
import { bindClerkToFlagsmith } from "./auth/clerkFlagsmith";
import { learnerId, learnerTraits } from "./learner/identity";
import { getList, initFlags, isEnabled, onFlagsChange, setTraits } from "./flags";

// Person 1 imports
import {
  TelemetryTracker,
  BugHuntSession,
  FirestoreSessionManager
} from "./person1";

// Person 2 imports
import { BugInjectionEngine, MutationVerifier, createRunTestsVerifier } from "./person2";

// Person 3 imports
import {
  ChallengeGrader,
  AdaptiveHintGenerator
} from "./person3";

// Challenges
import { makePrediction } from "./challenges/predictOutput";
import { ChallengePanel, HuntAnswer } from "./workspace/challengePanel";
import { startFailingCaseExperiment } from "./workspace/failingCaseExperiment";
import { renderMasteryCard, renderDemoSolutionButton } from "./workspace/masteryCard";

// Shared types from contracts
import {
  SupportedLanguage,
  ChallengeVerdict,
  GenerateBugRequest,
  GenerateBugResponse,
  TestCase
} from "./contracts";

// ============================================================================
// Grading and hints
// ============================================================================
const grader = new ChallengeGrader();
const hintGenerator = new AdaptiveHintGenerator();

// ============================================================================
// Page Setup
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
  const editor = createEditor(document.getElementById('editor')!, DEMO_STARTER_CODE);

  document.getElementById('resetBtn')?.addEventListener('click', () => {
    if (confirm("Reset the editor to the starter code?")) {
      saveDraft(storageKey(problem), language, null);
      saveEffort(storageKey(problem), language, null);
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
  let huntBug: GenerateBugResponse['mutation'];
  let boss = false;    // a Boss Round question is on screen
  let thinking = false; // a hint is on its way
  let grading = false; // a Bug Hunt fix is being tested
  let lastRun: { target: ActiveProblem; code: string; result: RunResult } | null = null;
  const challengePanel = new ChallengePanel(editor);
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

  trackEffort(editor, () => isLocked() || settingCode || document.body.classList.contains('view-catalog')
    ? null : { slug: storageKey(problem), language },
    code => !code.trim() || code === starterCode(problem, language));

  editor.onDidChangeModelContent(() => {
    if (settingCode || !loaded || hunt) return;
    const code = editor.getValue();
    const saved = saveDraft(storageKey(problem), language, code === starterCode(problem, language) ? null : code);
    saveState.textContent = saved ? 'Saved in this browser' : "Couldn't save your code in this browser";
  });

  /** Submissions tab for the problem on screen. */
  function showSubmissions(): void {
    renderSubmissions(loadSubmissions(storageKey(problem)), submission => {
      if (isLocked()) {
        showNotice('You can restore code once the current submission or challenge is over.');
        return;
      }
      const current = loadDraft(storageKey(problem), submission.language);
      if (current !== null && current !== submission.code
        && !confirm(`Replace your current ${LANGUAGE_LABELS[submission.language]} code with this submission?`)) return;
      saveDraft(storageKey(problem), submission.language, submission.code);
      switchLanguage(submission.language);
      document.querySelector('#langBtn span')!.textContent = LANGUAGE_LABELS[submission.language];
      showView('code', true);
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

  /** Whether the code is locked: nothing is loaded, or it's being judged or used in a challenge. */
  function isLocked(): boolean {
    return !loaded || submitting || grading || boss || hunt !== null;
  }

  /** Enable only what makes sense right now. */
  function updateControls(): void {
    const locked = isLocked();
    const disable = (id: string, off: boolean) => {
      const button = document.getElementById(id) as HTMLButtonElement | null;
      if (button) button.disabled = off;
    };
    // A Boss Round's answer has to be worked out, not run
    disable('runBtn', !loaded || running || submitting || grading || boss);
    disable('acceptBtn', locked || running);
    disable('hintBtn', !loaded || thinking);
    disable('resetBtn', locked);
    disable('langBtn', locked);
    editor.updateOptions({ readOnly: locked });
  }

  /** Stop the Bug Hunt, if any, and give the learner their own code back. */
  function endHunt(): void {
    if (!hunt) return;
    hunt.cancel();
    challengePanel.hide();
    setEditorCode(huntCode);
    hunt = null;
    updateControls();
  }

  function endBoss(): void {
    if (!boss) return;
    boss = false;
    challengePanel.hide();
    updateControls();
  }

  /** End any challenge, because the learner is leaving the problem. */
  function abandonChallenge(): void {
    endBoss();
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
  setupTabs(name => {
    const url = new URL(location.href);
    if (name === 'description') url.searchParams.delete('tab');
    else url.searchParams.set('tab', name);
    history.replaceState(null, '', url);
  });
  setupSplitters();
  setupViews();
  setupAiPanel();
  updateControls();
  const avatar = document.getElementById('avatar');
  if (avatar) avatar.title = userId;
  mountAccount(avatar);
  // Wire Clerk identity into Flagsmith after Clerk loads (non-blocking).
  // Guest/anonymous mode stays seamless when no user is signed in.
  getClerkInstance().then(clerk => {
    if (clerk) bindClerkToFlagsmith(clerk, language);
  }).catch(() => { /* Clerk unavailable or not configured — ignore */ });

  // ============================================================================
  // Routing: no ?problem → catalog, ?view=analytics → analytics, ?problem=demo → demo, ?problem=<slug> → LeetCode
  // ============================================================================

  const catalog = new CatalogPage(document.getElementById('catalogView')!, {
    onOpenProblem: openProblem,
    onOpenDemo: () => openProblem(DEMO_SLUG),
    onOpenAnalytics: () => goTo('?view=analytics'),
    libraryEnabled: () => isEnabled('leetcode_catalog'),
    demoButtonEnabled: () => isEnabled('show_demo_button')
  });

  const dashboard = new DashboardPage(document.getElementById('dashboardView')!, {
    onHome: () => goTo(location.pathname),
    onDemo: () => openProblem(DEMO_SLUG)
  });

  /** Open a page other than a problem, as a new history entry. */
  function goTo(url: string): void {
    history.pushState(null, '', url);
    route();
    window.scrollTo(0, 0);
  }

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
    document.body.classList.remove('view-catalog', 'view-dashboard');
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
    if (new URLSearchParams(location.search).get('problem') !== slug) {
      history.pushState(null, '', `?problem=${encodeURIComponent(slug)}`);
    }
    showWorkspace();
    if (slug === requestedSlug && loaded) {
      if (listIndex >= 0) problem.listIndex = listIndex;
      activateTab('tab', tabFromUrl());
    } else if (slug === DEMO_SLUG) {
      showDemoProblem();
    } else {
      loadLeetCodeProblem(slug, listIndex, summary);
    }
  }

  /** Problem panel tab from the URL (?tab=hints or ?tab=submissions). */
  function tabFromUrl(): string {
    const tab = new URLSearchParams(location.search).get('tab') ?? '';
    return ['hints', 'submissions'].includes(tab) ? tab : 'description';
  }

  function route(): void {
    navigation++;
    drawer.close();
    closeMenu();
    const slug = new URLSearchParams(location.search).get('problem');
    if (!slug) {
      abandonChallenge();
      if (!loaded) {
        // Drop an unfinished (or failed) load, so it can't take over the
        // catalog's URL and opening the problem again retries it
        loadToken++;
        requestedSlug = null;
      }
      // Analytics also uses view-catalog, which means "not in the workspace"
      const analytics = new URLSearchParams(location.search).get('view') === 'analytics';
      document.body.classList.add('view-catalog');
      document.body.classList.toggle('view-dashboard', analytics);
      if (analytics) {
        document.title = 'Analytics · ProveCode';
        dashboard.show();
        return;
      }
      document.title = 'Problems · ProveCode';
      catalog.show();
      applyBugHuntCopy();
      return;
    }
    showWorkspace();
    if (slug === requestedSlug) { // already showing or loading it
      activateTab('tab', loaded ? tabFromUrl() : 'description');
      return;
    }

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

  /**
   * @param withCustom also run the learner's own testcases (Run, not Submit)
   * @param submitCases the cases Submit runs (the problem's public suite, or its examples)
   */
  async function runCode(withCustom = false, submitCases?: SubmissionCases): Promise<RunResult | null> {
    if (running || grading || boss || !loaded || !isEnabled('code_runner')) return null;
    const custom = withCustom ? testcases.casesToRun() : null;
    if (withCustom && !custom) return null; // an invalid custom case is now shown
    // Browser-side runs are never the full suite (no hidden tests here)
    const { testCases, caseArgs, labels, scope }: { testCases: TestCase[]; caseArgs: string[][]; labels: string[]; scope: LocalRunScope } =
      custom ? { ...custom, scope: 'EXAMPLES_ONLY' }
      : submitCases ?? { testCases: problem.testCases, caseArgs: problem.caseArgs, labels: [], scope: 'EXAMPLES_ONLY' };
    running = true;
    updateControls();
    runButton.classList.add('busy');
    const target = problem;
    const code = editor.getValue();
    const resultBody = document.getElementById('resultBody')!;
    renderPending(resultBody);
    activateTab('ctab', 'result');
    showView('tests', true);
    try {
      const result = await runTests(language, code, target.meta, caseArgs, testCases,
        { allowedLanguages: getList('runnable_languages') });
      lastRun = { target, code, result };
      if (isShowing(target)) {
        renderRunResult(resultBody, result, paramNames(target), caseArgs, labels, scope);
        announce(`Test result: ${runVerdictLabel(result, scope)}`);
      }
      return result;
    } catch (err) {
      const failed: RunResult = { verdict: 'Runner Unavailable', cases: [], message: `The run couldn't finish: ${(err as Error).message}`, runtimeMs: null };
      if (isShowing(target)) {
        renderRunResult(resultBody, failed, paramNames(target), caseArgs, labels, scope);
        announce(`Test result: ${runVerdictLabel(failed, scope)}`);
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
    if (running || isLocked()) return;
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
    const effort = loadEffort(progressKey, language);
    const record = (kind: string, verdict: string, passed: boolean) => {
      const entry: Submission = { at: Date.now(), kind, verdict, passed, ...submitted };
      if (!recordSubmission(progressKey, entry)) showNotice("This submission couldn't be saved in this browser.");
      if (isShowing(target)) showSubmissions();
    };
    let attemptId: string | null = null; // for analytics; only tested code counts
    const onVerdict = (kind: string) => (verdict: ChallengeVerdict) => {
      if (attemptId) updateAttempt(attemptId, { result: verdict === 'PROVEN' ? 'proven' : 'not_yet' });
      record(kind, verdict === 'PROVEN' ? 'Proven' : 'Not Yet', verdict === 'PROVEN');
      if (verdict === 'PROVEN') recordProgress(progressKey, progressTitle, progressDifficulty, 'proven');
    };

    // Submit runs the problem's public suite (examples plus authored edge,
    // boundary and regression cases) where one exists, else its examples.
    // Hidden tests never run here: there's no trusted server yet.
    const cases = submissionCases(target.id, { testCases: target.testCases, caseArgs: target.caseArgs });

    // Only accepted code goes on to the Bug Hunt, so run the tests first
    // (unless the code_runner flag has the runner switched off).
    if (isEnabled('code_runner')) {
      const testRun = await runCode(false, cases);
      if (!testRun) return;
      // Code that couldn't be judged isn't an attempt, and never counts as accepted
      if (testRun.verdict === 'Not Supported' || testRun.verdict === 'Runner Unavailable' || testRun.verdict === 'Finished') {
        if (isShowing(target)) showNotice("Your code wasn't submitted because it couldn't be tested.");
        return;
      }
      recordProgress(progressKey, progressTitle, progressDifficulty, 'attempted');
      record('Tests', runVerdictLabel(testRun, cases.scope), testRun.verdict === 'Accepted');
      if (testRun.verdict !== 'Accepted') telemetry.recordFailedSubmission();
      else attemptId = addAttempt({ slug: progressKey, title: progressTitle, language: submitted.language, ...effort });
      if (testRun.verdict !== 'Accepted' || !isShowing(target)) return;
    } else {
      recordProgress(progressKey, progressTitle, progressDifficulty, 'attempted');
    }

    telemetry.recordAcceptance();

    // Inject a bug into the learner's own code with Person 2's engine. Each
    // candidate is really run and only used if it breaks a test. Without the
    // runner (or with verify_mutations off) no bug can be proven, so the
    // engine asks for the fallback: a Boss Round.
    // The engine checks the original and every mutant against the same cases
    // Submit just ran, so a planted bug always fails one of them
    const bugRequest: GenerateBugRequest = {
      sessionId,
      problemId: target.id,
      language: submitted.language,
      acceptedCode: code,
      testCases: cases.testCases
    };

    const verifier: MutationVerifier | undefined = isEnabled('code_runner') && isEnabled('verify_mutations')
      ? createRunTestsVerifier(candidateCode => runTests(bugRequest.language, candidateCode, target.meta, cases.caseArgs,
          cases.testCases, { allowedLanguages: getList('runnable_languages') }))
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
      await startBossRound(code, target, bugRequest.language, onVerdict('Boss Round'),
        () => { if (attemptId) updateAttempt(attemptId, { challenge: 'Boss Round' }); });
      return;
    }

    // Start the Bug Hunt (bring the code into view in the stacked layout)
    showView('code', true);
    if (attemptId) updateAttempt(attemptId, { challenge: 'Bug Hunt', rule: bugResponse.mutation.ruleApplied });
    showBugHunt(bugResponse.mutation, target, bugRequest.language, onVerdict('Bug Hunt'));
  }

  // ============================================================================
  // Hint Button
  // ============================================================================

  const hintButton = document.getElementById('hintBtn')! as HTMLButtonElement;
  /** Submit's boundary cases have 10,000-element inputs: don't send those whole to the hint model */
  const clipForHint = (text: string) => (text.length > 400 ? `${text.slice(0, 400)}… (${text.length} characters)` : text);
  // Each situation (a run, a challenge...) has its own series of hints
  let hintSituation = '';
  let hintLevel = 0;
  let shownHints: string[] = [];

  hintButton.addEventListener('click', async () => {
    telemetry.recordHintUsed();
    const target = problem;
    const code = editor.getValue();
    const run = lastRun?.target === target && lastRun.code === code ? lastRun.result : null;
    const failed = run?.cases.find(c => c.passed === false);
    const situation = JSON.stringify([storageKey(target), language, !!hunt, boss, code, run?.verdict]);
    if (situation !== hintSituation) {
      hintLevel = 0;
      shownHints = [];
    }
    hintLevel++;
    hintSituation = situation;
    thinking = true;
    updateControls();
    hintButton.classList.add('busy');

    const hint = await hintGenerator.generateHint({
      problemId: target.id,
      problemDescription: target.description,
      language,
      currentCode: code,
      hintLevel,
      title: target.title,
      previousHints: shownHints,
      starterCode: starterCode(target, language),
      topics: target.leetcode?.tags ?? ['Arrays', 'Iteration'],
      problemHints: target.leetcode?.hints,
      lastRun: run ? {
        verdict: run.verdict,
        message: run.message,
        input: failed ? clipForHint(failed.input.replace(/\n/g, ', ')) : undefined,
        expected: failed?.expected,
        output: failed?.output ?? undefined
      } : undefined,
      bugHunt: hunt && huntBug ? {
        rule: huntBug.ruleApplied,
        input: clipForHint(huntBug.failingTestCase.input.replace(/\n/g, ', ')),
        expected: huntBug.failingTestCase.expectedOutput,
        actual: huntBug.failingTestCase.actualOutput
      } : undefined,
      predicting: boss
    }).finally(() => {
      thinking = false;
      hintButton.classList.remove('busy');
      updateControls();
    });
    // A hint about the code must not appear once a challenge has started
    const stillApplies = JSON.stringify([!!hunt, boss]) === JSON.stringify(JSON.parse(situation).slice(2, 4));
    if (!isShowing(target) || !stillApplies) return;
    if (situation === hintSituation) shownHints.push(hint.hintText);
    showHint(hint.hintText, hint.executedOn);
  });

  // ============================================================================
  // Language and problem switching
  // ============================================================================

  /** Language picked in the menu. Each language keeps its own draft. */
  function switchLanguage(newLang: SupportedLanguage): boolean {
    if (isLocked()) return false;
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
    activateTab('tab', tabFromUrl());
    activateTab('ctab', 'testcase');

    showCode();
    resetViews();
    setProblemUrl(detail ? detail.slug : null);
    drawer.setActive(detail ? detail.slug : null);
    updateControls();
  }

  function showDemoProblem(): void {
    abandonChallenge();
    loadToken++;
    requestedSlug = DEMO_SLUG;
    activateProblem(DEMO_PROBLEM);
    // Add "Load Working Solution" helper for hackathon judges to test the full flow
    renderDemoSolutionButton(DEMO_SLUG, code => setEditorCode(code));
  }

  async function loadLeetCodeProblem(slug: string, listIndex: number, summary?: ProblemSummary): Promise<void> {
    abandonChallenge();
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

  function showBugHunt(
    mutation: NonNullable<GenerateBugResponse['mutation']>, target: ActiveProblem, lang: SupportedLanguage,
    onVerdict: (verdict: ChallengeVerdict) => void
  ): void {
    huntCode = editor.getValue();
    huntBug = mutation;
    let fix = '';
    const experiment = startFailingCaseExperiment(mutation.failingTestCase);
    const bugHunt = new BugHuntSession(editor, result => {
      endHunt();
      gradeHunt(mutation, target, lang, { line: result.selectedLine, fix, explanation: result.explanation }, result.timeTakenSec, verdict => {
        onVerdict(verdict);
        experiment.recordVerdict(verdict);
      });
    }, bugHuntSeconds());

    hunt = bugHunt; // before start(), so the injected bug isn't saved as a draft
    bugHunt.start(mutation);
    const privacyNote = aiConfigured() && (aiSetting() === 'auto' || aiSetting() === 'cloud')
      ? " If it does, Google's Gemini may review your answer (change this in the Hints tab)." : '';
    challengePanel.showHunt(privacyNote, experiment.shownCase, answer => {
      fix = answer.fix;
      bugHunt.recordSelection(answer.line, answer.explanation); // stops the clock
    }, () => bugHunt.recordSelection(0, ''));
    updateControls();
  }

  async function gradeHunt(
    mutation: NonNullable<GenerateBugResponse['mutation']>, target: ActiveProblem, lang: SupportedLanguage,
    answer: HuntAnswer, timeTakenSec: number, onVerdict: (verdict: ChallengeVerdict) => void
  ): Promise<void> {
    const session = telemetry.getSession();
    grading = true;
    updateControls();
    try {
      // Really run the learner's fix, if it's on the right line
      let fixPassesTests: boolean | null = null;
      if (answer.line === mutation.brokenLine && isEnabled('code_runner')) {
        renderPending(document.getElementById('resultBody')!, 'Testing your fix…');
        activateTab('ctab', 'result');
        showView('tests', true);
        const lines = mutation.mutatedCode.split('\n');
        lines[answer.line - 1] = answer.fix;
        // The fix must pass the same cases the bug was planted against
        const cases = submissionCases(target.id, { testCases: target.testCases, caseArgs: target.caseArgs });
        const result = await runTests(lang, lines.join('\n'), target.meta, cases.caseArgs, cases.testCases,
          { allowedLanguages: getList('runnable_languages') }).catch(() => null);
        if (result && result.verdict !== 'Runner Unavailable' && result.verdict !== 'Not Supported') {
          fixPassesTests = result.verdict === 'Accepted';
        }
      }
      const grade = await grader.gradeBugHuntExplanation({
        sessionId,
        problemId: target.id,
        language: lang,
        originalLineText: mutation.originalLineText,
        mutatedLineText: mutation.mutatedLineText,
        actualBrokenLine: mutation.brokenLine,
        userSelectedLine: answer.line,
        userExplanation: answer.explanation,
        timeRemainingSec: Math.max(0, bugHuntSeconds() - timeTakenSec),
        fixPassesTests,
        userFix: answer.fix
      });
      onVerdict(grade.verdict);
      if (isShowing(target)) {
        showVerdict('Bug Hunt', grade.verdict, grade.feedback,
          grade.review ? `Fix checked by running it · Explanation reviewed by ${RUNTIME_LABELS[grade.review.reviewedOn]}` : 'Checked by running your fix', nextAction(grade.verdict));
        // Show Proven Mastery summary card when the learner completes a Bug Hunt
        const resultBody = document.getElementById('resultBody');
        if (resultBody && grade.verdict === 'PROVEN') {
          renderMasteryCard(resultBody, {
            problemTitle: target.title,
            challengeKind: 'Bug Hunt',
            timeTakenSec,
            runtime: grade.executedOn,
            verdict: grade.verdict,
          });
        }
      }

      firestoreManager.saveSession({
        ...session,
        bugHunt: {
          triggered: true,
          ruleApplied: mutation.ruleApplied,
          selectedLine: answer.line,
          actualBrokenLine: mutation.brokenLine,
          userExplanation: answer.explanation,
          timeTakenSec,
          verdict: grade.verdict,
          gradedBy: grade.executedOn
        }
      });
    } finally {
      grading = false;
      updateControls();
    }
  }

  async function startBossRound(
    code: string, target: ActiveProblem, lang: SupportedLanguage, onVerdict: (verdict: ChallengeVerdict) => void,
    onStart: () => void
  ): Promise<void> {
    const prediction = isEnabled('code_runner')
      ? await makePrediction(target.meta, target.caseArgs, cases => runTests(lang, code, target.meta, cases, [],
          { allowedLanguages: getList('runnable_languages') })).catch(() => null)
      : null;
    if (!isShowing(target)) return;
    if (!prediction) {
      showNotice("There's no fair challenge for this solution yet, so it stays as attempted. A different solution may get one.");
      return;
    }
    const names = paramNames(target);
    const challenge = await grader.generateBossRoundChallenge({
      sessionId,
      problemId: target.id,
      problemDescription: target.description,
      language: lang,
      acceptedCode: code,
      prediction: { input: prediction.args.map((value, i) => `${names[i]} = ${value}`).join('\n'), output: prediction.output }
    });
    if (!isShowing(target)) return;

    boss = true;
    onStart();
    showView('code', true);
    challengePanel.showBoss(challenge.question, challenge.input, async userAnswer => {
      endBoss();
      const grade = await grader.gradeBossRoundAnswer({
        challengeId: challenge.challengeId,
        question: challenge.question,
        expectedConcept: challenge.expectedConcept,
        acceptedCode: code,
        userAnswer
      });
      onVerdict(grade.verdict);
      if (isShowing(target)) {
        showVerdict('Boss Round', grade.verdict, grade.feedback, 'Checked by running your code', nextAction(grade.verdict));
        // Show Proven Mastery summary card when the learner completes a Boss Round
        const resultBody = document.getElementById('resultBody');
        if (resultBody && grade.verdict === 'PROVEN') {
          renderMasteryCard(resultBody, {
            problemTitle: target.title,
            challengeKind: 'Boss Round',
            timeTakenSec: grade.latencyMs / 1000,
            runtime: grade.executedOn,
            verdict: grade.verdict,
          });
        }
      }
    }, () => {
      endBoss();
      showNotice('Boss Round skipped. Submit again for a new question.');
    });
    updateControls();
  }

  /** After a proven problem, offer the next one. */
  function nextAction(verdict: ChallengeVerdict): { label: string; run: () => void } | undefined {
    return verdict === 'PROVEN' && isEnabled('leetcode_catalog')
      ? { label: 'Next problem', run: () => stepProblem(1) } : undefined;
  }
});

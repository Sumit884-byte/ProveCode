// ============================================================================
// Main Application Entry Point
// Ties together all three developer tracks
// ============================================================================

// Styles first: same cascade position as the former inline <style>
import './styles/app.css';

// @ts-ignore
import * as monaco from 'monaco-editor';
import DOMPurify from 'dompurify';

// LeetCode problem source + Problem List drawer
import { ProblemDetail, ProblemMeta, ProblemSummary, fetchProblem, fetchRandomSlug } from "./leetcode/api";

// Code runner (Piston backend)
import { RunResult, runTests } from "./runner/run";
import { renderPending, renderRunResult } from "./runner/resultView";
import { configureTypeScript } from "./runner/typescript";
import { ProblemDrawer } from "./workspace/problemDrawer";

// Person 2 imports
import { BugInjectionEngine } from "./person2";

// Learner progress (localStorage)
import { onProgressChange, recordProgress } from "./learner/progress";

// Feature flags (Flagsmith) and learner identity
import { getList, getNumber, initFlags, isEnabled, onFlagsChange, setTraits } from "./flags";
import { learnerId, learnerTraits } from "./learner/identity";

// Catalog (home) page
import { CatalogPage } from "./catalog/catalogPage";
import { showMenu } from "./ui/menu";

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

const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  cpp: 'C++', java: 'Java', python: 'Python3', javascript: 'JavaScript', typescript: 'TypeScript'
};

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

  const demoStarterCode = `function findMax(arr: number[]): number {
  let max = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > max) {
      max = arr[i];
    }
  }
  return max;
}`;

  const editor = monaco.editor.create(document.getElementById('editor')!, {
    value: demoStarterCode,
    language: "typescript",
    theme: "provecode-dark",
    automaticLayout: true,
    fontSize: 14,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    padding: { top: 10 },
    renderLineHighlight: "line"
  });

  // Narrow screens: wrap long lines instead of scrolling sideways
  const narrowScreen = window.matchMedia('(max-width: 600px)');
  const fitEditorToScreen = () => editor.updateOptions({
    wordWrap: narrowScreen.matches ? 'on' : 'off',
    fontSize: narrowScreen.matches ? 13 : 14,
    lineNumbersMinChars: narrowScreen.matches ? 3 : 5,
    folding: !narrowScreen.matches
  });
  fitEditorToScreen();
  narrowScreen.addEventListener('change', fitEditorToScreen);

  configureTypeScript();

  const cursorPos = document.getElementById('cursorPos');
  editor.onDidChangeCursorPosition((e: any) => {
    if (cursorPos) cursorPos.textContent = `Ln ${e.position.lineNumber}, Col ${e.position.column}`;
  });

  document.getElementById('resetBtn')?.addEventListener('click', () => {
    if (confirm("Reset the editor to the starter code?")) editor.setValue(starterCodeFor(language));
  });

  // ============================================================================
  // Telemetry Setup
  // ============================================================================
  
  // ============================================================================
  // Active problem state (built-in demo or a LeetCode problem)
  // ============================================================================

  interface ActiveProblem {
    id: string;
    title: string;
    difficulty: "Easy" | "Medium" | "Hard";
    description: string;           // plain text, sent to the AI features
    testCases: TestCase[];
    leetcode: ProblemDetail | null; // null for the built-in demo
    meta: ProblemMeta | null;       // function signature, for running tests
    caseArgs: string[][];           // raw argument values per test case
    listIndex: number;              // position in the Problem List (-1 = demo)
  }

  const demoProblem: ActiveProblem = {
    id: "prob-001",
    title: "Find Maximum in Array",
    difficulty: "Medium",
    description: "Find Maximum in Array",
    testCases: [
      { id: "tc-1", input: "[1, 5, 3, 9, 2]", expectedOutput: "9" },
      { id: "tc-2", input: "[-3, -1, -7, -2]", expectedOutput: "-1" },
      { id: "tc-3", input: "[42]", expectedOutput: "42" }
    ],
    leetcode: null,
    meta: { name: 'findMax', params: [{ name: 'arr', type: 'integer[]' }], return: { type: 'integer' } },
    caseArgs: [['[1, 5, 3, 9, 2]'], ['[-3, -1, -7, -2]'], ['[42]']],
    listIndex: -1
  };

  let problem: ActiveProblem = demoProblem;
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
  const sessionId = "session-" + Date.now();

  let telemetry = startTelemetry();

  function startTelemetry(): TelemetryTracker {
    const t = new TelemetryTracker(sessionId, userId, problem.id, problem.title, problem.difficulty, language);
    t.recordFirstRun();
    return t;
  }

  const browser = new ProblemDrawer({
    demoTitle: demoProblem.title,
    onSelectDemo: () => showDemoProblem(),
    onSelect: (summary, index) => loadLeetCodeProblem(summary.slug, index, summary)
  });

  setupLanguageSelector();
  setupProblemSelector();
  setupProblemHeader();
  setupTabs();

  // ============================================================================
  // Routing: no ?problem → catalog, ?problem=demo → demo, ?problem=<slug> → LeetCode
  // ============================================================================

  const DEMO_SLUG = 'demo';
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

    const shownSlug = problem.leetcode ? problem.leetcode.slug : (problem === demoProblem && requestedSlug ? DEMO_SLUG : null);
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
      showHint('LeetCode problems are unavailable right now, so here is the demo challenge instead.');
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
  // Accept Submission Workflow
  // ============================================================================
  
  // ============================================================================
  // Run: execute the code against the example testcases
  // ============================================================================

  const runButton = document.getElementById('runBtn') as HTMLButtonElement;
  let running = false;

  function paramNamesFor(p: ActiveProblem): string[] {
    if (p.meta?.classname) return ['operations', 'arguments'];
    return (p.meta?.params ?? []).map(param => param.name);
  }

  async function runCode(): Promise<RunResult | null> {
    if (running || !isEnabled('code_runner')) return null;
    running = true;
    runButton.disabled = true;
    runButton.classList.add('busy');
    const target = problem;
    const resultBody = document.getElementById('resultBody')!;
    renderPending(resultBody);
    activateTab('ctab', 'result');
    if (window.matchMedia('(max-width: 900px)').matches) {
      document.querySelector('.console-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    try {
      const result = await runTests(language, editor.getValue(), target.meta, target.caseArgs, target.testCases,
        { allowedLanguages: getList('runnable_languages') });
      if (problem === target) renderRunResult(resultBody, result, paramNamesFor(target), target.caseArgs);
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

  // LeetCode shortcuts: Ctrl/Cmd + ' runs, Ctrl/Cmd + Enter submits
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Quote, () => runButton.click());
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => acceptButton.click());
  document.addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey) || document.body.classList.contains('view-catalog')) return;
    if (e.key === "'") { e.preventDefault(); runButton.click(); }
    else if (e.key === 'Enter') { e.preventDefault(); acceptButton.click(); }
  });

  const acceptButton = document.getElementById('acceptBtn')! as HTMLButtonElement;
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
        showHint(`Tests weren't run: ${testRun.message} Continuing to the Bug Hunt anyway.`);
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
        bugResponse = await new BugInjectionEngine(language, problem.testCases)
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
      showBossRound(bossChallenge, editor, sessionId, problem.id, language, onVerdict);
      return;
    }
    
    // Start the Bug Hunt loop (bring the code into view in the stacked layout)
    if (window.matchMedia('(max-width: 900px)').matches) {
      document.querySelector('.code-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    showBugHunt(bugResponse.mutation, editor, telemetry, sessionId, problem.id, language, onVerdict);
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
  // Firestore Session Management
  // ============================================================================
  
  const firestoreManager = new FirestoreSessionManager;
  
  // ============================================================================
  // UI Helper Functions
  // ============================================================================
  
  function setupLanguageSelector(): void {
    const btn = el('button', 'lang-btn');
    btn.id = 'langBtn';
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-label', 'Change language');
    const label = el('span', undefined, LANGUAGE_LABELS[language]);
    btn.appendChild(label);
    btn.insertAdjacentHTML('beforeend',
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>');

    btn.addEventListener('click', () => showMenu(btn,
      (Object.keys(LANGUAGE_LABELS) as SupportedLanguage[]).map(lang => ({
        label: LANGUAGE_LABELS[lang], value: lang, checked: lang === language
      })),
      newLang => {
        if (newLang === language) return;
        const current = editor.getValue();
        const untouched = current.trim() === '' || current === starterCodeFor(language);
        if (!untouched && !confirm(`Switch to ${LANGUAGE_LABELS[newLang]}? Your ${LANGUAGE_LABELS[language]} code will be replaced with the ${LANGUAGE_LABELS[newLang]} starter code.`)) return;
        language = newLang;
        setTraits(learnerTraits(newLang));
        label.textContent = LANGUAGE_LABELS[newLang];
        monaco.editor.setModelLanguage(editor.getModel(), newLang);
        editor.setValue(starterCodeFor(newLang));
      },
      { label: 'Language', columnSize: 8 }));
    (document.getElementById('langSlot') ?? document.body).appendChild(btn);
  }
  
  function setupProblemSelector(): void {
    const btn = el('button', 'nav-btn problem-btn');
    btn.id = 'problemListBtn';
    btn.title = 'Open problem list';
    btn.appendChild(el('span', undefined, 'Problem List'));
    btn.addEventListener('click', () => {
      if (isEnabled('leetcode_catalog')) browser.open();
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
        showHint(`Couldn't pick a random problem: ${(err as Error).message}`);
      }
    });
  }

  async function stepProblem(delta: number): Promise<void> {
    if (delta < 0 && problem.listIndex === 0) return showDemoProblem();
    if (delta < 0 && problem.listIndex < 0) return;
    try {
      const next = await browser.neighbor(problem.listIndex, delta);
      if (next) loadLeetCodeProblem(next.problem.slug, next.index, next.problem);
    } catch (err) {
      showHint(`Couldn't load the ${delta > 0 ? 'next' : 'previous'} problem: ${(err as Error).message}`);
    }
  }

  function setupProblemHeader(): void {
    const avatar = document.getElementById('avatar');
    if (avatar) avatar.title = userId;
  }

  function starterCodeFor(lang: SupportedLanguage): string {
    if (problem.leetcode) return problem.leetcode.snippets[lang] ?? '';
    return lang === 'typescript' ? demoStarterCode : '';
  }

  function setHeader(title: string, difficulty: ActiveProblem['difficulty'] | null, tags: string[], url: string | null): void {
    document.getElementById('problemTitle')!.textContent = title;
    const diffTag = document.getElementById('difficultyTag')!;
    diffTag.className = difficulty ? `tag diff-${difficulty}` : 'tag';
    diffTag.textContent = difficulty ?? '';
    diffTag.hidden = !difficulty;
    document.getElementById('topicTags')!.replaceChildren(...tags.map(t => el('span', 'tag', t)));
    const link = document.getElementById('sourceLink') as HTMLAnchorElement;
    link.hidden = !url;
    if (url) link.href = url;
    const btnLabel = document.querySelector('#problemListBtn span');
    if (btnLabel) btnLabel.textContent = title || 'Problem List';
    document.title = title ? `${title} · ProveCode` : 'ProveCode';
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

    const content = document.getElementById('problemContent')!;
    if (!detail) {
      const tpl = document.getElementById('demoContent') as HTMLTemplateElement;
      content.replaceChildren(tpl.content.cloneNode(true));
      renderExamples(next.testCases);
      applyBugHuntCopy();
    } else if (detail.contentHtml) {
      content.innerHTML = DOMPurify.sanitize(detail.contentHtml);
      content.querySelectorAll('a').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
    } else {
      const locked = el('div', 'locked');
      locked.append(
        el('p', undefined, 'This is a LeetCode Premium problem, so its description is not available here.'),
        Object.assign(el('a', 'link-btn', 'Open it on LeetCode ↗'), { href: detail.url, target: '_blank', rel: 'noopener noreferrer' })
      );
      content.replaceChildren(locked);
    }
    document.querySelector('[data-page="description"]')?.closest('.panel-body')?.scrollTo(0, 0);

    renderProblemHints(detail ? detail.hints : []);
    document.getElementById('hintList')!.replaceChildren(
      el('p', 'empty', 'No hints yet. Use the Hint button in the top bar.'));
    document.getElementById('resultBody')!.replaceChildren(
      el('p', 'empty', 'You must submit your code first.'));
    renderTestcases(next.testCases);
    activateTab('tab', 'description');
    activateTab('ctab', 'testcase');

    if (!keepEditor) editor.setValue(starterCodeFor(language));
    setProblemUrl(detail ? detail.slug : null);
    browser.setActive(detail ? detail.slug : null);
  }

  function showDemoProblem(): void {
    loadToken++;
    requestedSlug = DEMO_SLUG;
    activateProblem(demoProblem);
  }

  async function loadLeetCodeProblem(slug: string, listIndex: number, summary?: ProblemSummary): Promise<void> {
    const token = ++loadToken;
    requestedSlug = slug;
    setHeader(summary ? `${summary.frontendId}. ${summary.title}` : 'Loading…', summary?.difficulty ?? null, summary?.tags ?? [], null);
    const content = document.getElementById('problemContent')!;
    content.replaceChildren(...[90, 100, 75, 0, 95, 60].map(w => {
      const line = el('div', 'loading-line');
      line.style.width = `${w}%`;
      if (!w) line.style.visibility = 'hidden';
      return line;
    }));
    activateTab('tab', 'description');

    try {
      const detail = await fetchProblem(slug);
      if (token !== loadToken) return; // a newer selection won
      activateProblem({
        id: `lc-${detail.slug}`,
        title: detail.title,
        difficulty: detail.difficulty,
        description: problemText(detail),
        testCases: detail.testCases,
        leetcode: detail,
        meta: detail.meta,
        caseArgs: detail.caseArgs,
        listIndex: listIndex >= 0 ? listIndex : Math.max(Number(detail.frontendId) - 1, 0)
      });
    } catch (err) {
      if (token !== loadToken) return;
      setHeader("Couldn't load problem", null, [], null);
      const box = el('div', 'error-box');
      const retry = el('button', 'link-btn', 'Try again');
      retry.addEventListener('click', () => loadLeetCodeProblem(slug, listIndex, summary));
      const back = el('button', 'link-btn', 'Back to the demo problem');
      back.addEventListener('click', () => showDemoProblem());
      box.append(el('p', undefined, (err as Error).message), retry, document.createTextNode(' · '), back);
      content.replaceChildren(box);
    }
  }

  function problemText(detail: ProblemDetail): string {
    if (!detail.contentHtml) return detail.title;
    const doc = new DOMParser().parseFromString(detail.contentHtml, 'text/html');
    return `${detail.title}\n\n${(doc.body.textContent ?? '').trim()}`;
  }

  function renderProblemHints(hints: string[]): void {
    const container = document.getElementById('problemHints')!;
    container.replaceChildren();
    if (!hints.length) return;
    container.appendChild(el('div', 'section-label', 'Problem hints'));
    hints.forEach((hint, i) => {
      const item = el('details', 'hint-item');
      const summary = el('summary', undefined, `Hint ${i + 1}`);
      const body = el('div');
      body.innerHTML = DOMPurify.sanitize(hint);
      item.append(summary, body);
      container.appendChild(item);
    });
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
    chips.replaceChildren();
    detail.replaceChildren();
    if (!cases.length) {
      detail.appendChild(el('p', 'empty', 'No example testcases for this problem.'));
      return;
    }
    const select = (index: number) => {
      Array.from(chips.children).forEach((c, i) => c.classList.toggle('active', i === index));
      const tc = cases[index];
      const rows: HTMLElement[] = [];
      if (problem.leetcode) {
        // LeetCode inputs are "name = value" lines, one per parameter
        tc.input.split('\n').forEach(line => {
          const eq = line.indexOf(' = ');
          rows.push(el('div', 'tc-label', eq > 0 ? `${line.slice(0, eq)} =` : 'Input'));
          rows.push(el('code', 'tc-value', eq > 0 ? line.slice(eq + 3) : line));
        });
      } else {
        rows.push(el('div', 'tc-label', 'arr ='), el('code', 'tc-value', tc.input));
      }
      rows.push(el('div', 'tc-label', 'Expected ='), el('code', 'tc-value', tc.expectedOutput || '—'));
      detail.replaceChildren(...rows);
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
    // In the stacked (tablet/phone) layout the console may be off-screen
    if (window.matchMedia('(max-width: 900px)').matches) {
      document.querySelector('.console-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    const list = document.getElementById('submissionList');
    if (list) {
      list.querySelector('.empty')?.remove();
      const item = el('div', 'hint-item');
      item.appendChild(el('div', 'hint-meta', `${new Date().toLocaleTimeString()} · ${title}`));
      item.appendChild(el('div', `result-verdict ${verdict}`, verdict === 'PROVEN' ? 'Proven' : 'Not Yet'));
      list.prepend(item);
    }
  }
  
  /** Bug Hunt time limit from the bug_hunt_seconds remote config (default 90). */
  function bugHuntSeconds(): number {
    return Math.round(getNumber('bug_hunt_seconds', 15, 600));
  }

  /** Keep copy that mentions the time limit in sync with the flag. */
  function applyBugHuntCopy(): void {
    const seconds = String(bugHuntSeconds());
    document.querySelectorAll('[data-bug-hunt-seconds]').forEach(el => { el.textContent = seconds; });
  }
  onFlagsChange(applyBugHuntCopy);

  function showBugHunt(mutation: any, editor: any, telemetry: any, sessionId: string, problemId: string, language: SupportedLanguage, onVerdict?: (verdict: ChallengeVerdict) => void): void {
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
  
  function showBossRound(bossChallenge: BossRoundChallenge, editor: any, sessionId: string, problemId: string, language: SupportedLanguage, onVerdict?: (verdict: ChallengeVerdict) => void): void {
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
          onVerdict?.(gradeResponse.verdict);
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

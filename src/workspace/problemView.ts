// ============================================================================
// Rendering of the problem panels: header, description (demo template,
// sanitized LeetCode HTML or a Premium lock), loading and error states,
// problem hints, examples, the Testcase console and tab switching.
// ============================================================================

import DOMPurify from 'dompurify';
import type { TestCase } from '../contracts';
import type { ProblemDetail } from '../leetcode/api';
import { el } from '../ui/dom';
import type { ActiveProblem } from './problem';

export function setHeader(title: string, difficulty: ActiveProblem['difficulty'] | null, tags: string[], url: string | null): void {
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

/** Description panel for a problem: demo template, LeetCode HTML or Premium lock. */
export function renderDescription(problem: ActiveProblem): void {
  const content = document.getElementById('problemContent')!;
  const detail = problem.leetcode;
  if (!detail) {
    const tpl = document.getElementById('demoContent') as HTMLTemplateElement;
    content.replaceChildren(tpl.content.cloneNode(true));
    renderExamples(problem.testCases);
  } else if (detail.contentHtml) {
    content.innerHTML = DOMPurify.sanitize(detail.contentHtml);
    content.querySelectorAll('a').forEach(a => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
  } else {
    content.replaceChildren(premiumLock(detail));
  }
  document.querySelector('[data-page="description"]')?.closest('.panel-body')?.scrollTo(0, 0);
}

function premiumLock(detail: ProblemDetail): HTMLElement {
  const locked = el('div', 'locked');
  locked.append(
    el('p', undefined, 'This is a LeetCode Premium problem, so its description is not available here.'),
    Object.assign(el('a', 'link-btn', 'Open it on LeetCode ↗'), { href: detail.url, target: '_blank', rel: 'noopener noreferrer' })
  );
  return locked;
}

/** Skeleton lines while a problem loads. */
export function renderLoading(): void {
  document.getElementById('problemContent')!.replaceChildren(...[90, 100, 75, 0, 95, 60].map(w => {
    const line = el('div', 'loading-line');
    line.style.width = `${w}%`;
    if (!w) line.style.visibility = 'hidden';
    return line;
  }));
}

export function renderLoadError(message: string, onRetry: () => void, onBack: () => void): void {
  const box = el('div', 'error-box');
  const retry = el('button', 'link-btn', 'Try again');
  retry.addEventListener('click', onRetry);
  const back = el('button', 'link-btn', 'Back to the demo problem');
  back.addEventListener('click', onBack);
  box.append(el('p', undefined, message), retry, document.createTextNode(' · '), back);
  document.getElementById('problemContent')!.replaceChildren(box);
}

export function renderProblemHints(hints: string[]): void {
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

/** Clear everything tied to a problem (while another loads, or after it fails to). */
export function clearProblemPanels(): void {
  renderProblemHints([]);
  resetProblemPanels();
  document.getElementById('caseChips')!.replaceChildren();
  document.getElementById('caseDetail')!.replaceChildren(el('p', 'empty', 'No problem loaded.'));
}

/** Empty states for the per-problem lists and panels. */
export function resetProblemPanels(): void {
  document.getElementById('hintList')!.replaceChildren(
    el('p', 'empty', 'No hints yet. Use the Hint button in the top bar.'));
  document.getElementById('submissionList')!.replaceChildren(
    el('p', 'empty', 'No submissions yet.'));
  document.getElementById('resultBody')!.replaceChildren(
    el('p', 'empty', 'Run your code to see results here.'));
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

/**
 * Testcase console: one chip per case.
 * @param namedInputs LeetCode inputs are "name = value" lines, one per parameter
 */
export function renderTestcases(cases: TestCase[], namedInputs: boolean): void {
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
    if (namedInputs) {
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
  select(0);
}

/** Switch a tab group: 'tab' = problem panel, 'ctab' = console panel. */
export function activateTab(attr: 'tab' | 'ctab', name: string): void {
  const pageAttr = attr === 'tab' ? 'page' : 'cpage';
  document.querySelectorAll<HTMLElement>(`[data-${attr}]`).forEach(t =>
    t.classList.toggle('active', t.dataset[attr] === name));
  document.querySelectorAll<HTMLElement>(`[data-${pageAttr}]`).forEach(p => {
    p.hidden = p.dataset[pageAttr] !== name;
  });
}

export function setupTabs(): void {
  document.querySelectorAll<HTMLElement>('[data-tab]').forEach(t =>
    t.addEventListener('click', () => activateTab('tab', t.dataset.tab!)));
  document.querySelectorAll<HTMLElement>('[data-ctab]').forEach(t =>
    t.addEventListener('click', () => activateTab('ctab', t.dataset.ctab!)));
}

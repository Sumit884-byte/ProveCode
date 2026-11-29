// ============================================================================
// Rendering of the problem panels: header, description (demo template,
// sanitized LeetCode HTML or a Premium lock), loading and error states,
// problem hints, examples and tab switching.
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
  document.getElementById('submissionList')!.replaceChildren(el('p', 'empty', 'No problem loaded.'));
  renderProblemHints([]);
  resetProblemPanels();
  document.getElementById('caseChips')!.replaceChildren();
  document.getElementById('caseDetail')!.replaceChildren(el('p', 'empty', 'No problem loaded.'));
}

/** Empty states for the per-problem lists and panels. */
export function resetProblemPanels(): void {
  document.getElementById('hintList')!.replaceChildren(
    el('p', 'empty', 'No hints yet. Use the Hint button in the top bar.'));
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

/** Switch a tab group: 'tab' = problem panel, 'ctab' = console panel. */
export function activateTab(attr: 'tab' | 'ctab', name: string): void {
  const pageAttr = attr === 'tab' ? 'page' : 'cpage';
  document.querySelectorAll<HTMLElement>(`[data-${attr}]`).forEach(t =>
    selectTab(t, t.dataset[attr] === name));
  document.querySelectorAll<HTMLElement>(`[data-${pageAttr}]`).forEach(p => {
    p.hidden = p.dataset[pageAttr] !== name;
  });
}

function selectTab(tab: HTMLElement, selected: boolean): void {
  tab.classList.toggle('active', selected);
  tab.setAttribute('aria-selected', String(selected));
  tab.tabIndex = selected ? 0 : -1; // one Tab stop per group; arrow keys move within it
}

/** @param onProblemTab called when the learner opens a tab in the problem panel */
export function setupTabs(onProblemTab: (name: string) => void): void {
  for (const attr of ['tab', 'ctab'] as const) {
    const tabs = Array.from(document.querySelectorAll<HTMLElement>(`[data-${attr}]`));
    tabs.forEach((tab, i) => {
      const name = tab.dataset[attr]!;
      const page = document.querySelector<HTMLElement>(`[data-${attr === 'tab' ? 'page' : 'cpage'}="${name}"]`)!;
      tab.id = `${attr}-${name}`;
      page.id = `${attr}-${name}-panel`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', page.id);
      page.setAttribute('role', 'tabpanel');
      page.setAttribute('aria-labelledby', tab.id);
      selectTab(tab, tab.classList.contains('active'));

      const open = (tabName: string) => {
        activateTab(attr, tabName);
        if (attr === 'tab') onProblemTab(tabName);
      };
      tab.addEventListener('click', () => open(name));
      tab.addEventListener('keydown', e => {
        const target = e.key === 'ArrowRight' ? (i + 1) % tabs.length
          : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length
          : e.key === 'Home' ? 0
          : e.key === 'End' ? tabs.length - 1 : -1;
        if (target < 0) return;
        e.preventDefault();
        open(tabs[target].dataset[attr]!);
        tabs[target].focus();
      });
    });
  }
}

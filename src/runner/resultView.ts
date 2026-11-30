// ============================================================================
// Test Result panel: verdict + runtime, per-case tabs with pass/fail dots,
// and Input / Output / Expected / Stdout blocks (or the error output).
// ============================================================================

import type { RunResult } from "./run";
import type { VerificationScope } from "../verification/suite";

function el(tag: string, className?: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function renderPending(container: HTMLElement, label = 'Running…'): void {
  const box = el('div', 'run-pending');
  box.append(el('span', 'spinner'), el('span', undefined, label));
  container.replaceChildren(box);
}

/**
 * Scopes a run produced in this browser can have. FULL_SUITE is deliberately
 * not allowed: a browser-side result is never authoritative, so nothing here
 * can render plain "Accepted". That needs a server verdict (roadmap Phase 3).
 */
export type LocalRunScope = Exclude<VerificationScope, 'FULL_SUITE'>;

/**
 * The verdict wording for a browser-side run, used by the result panel,
 * submission records and screen-reader announcements so they always agree.
 * A pass is always qualified: never bare "Accepted".
 */
export function runVerdictLabel(result: Pick<RunResult, 'verdict'>, scope: LocalRunScope = 'EXAMPLES_ONLY'): string {
  if (result.verdict !== 'Accepted') return result.verdict;
  return scope === 'PUBLIC_SUITE' ? 'Accepted (public tests only)' : 'Accepted (visible tests only)';
}

/** The note under a pass, saying what was and wasn't checked. */
export function runScopeNote(result: Pick<RunResult, 'verdict' | 'cases'>, scope: LocalRunScope = 'EXAMPLES_ONLY'): string | null {
  if (result.verdict !== 'Accepted') return null;
  const n = result.cases.length;
  const tests = `${n} test${n === 1 ? '' : 's'}`;
  return scope === 'PUBLIC_SUITE'
    ? `Passed all ${tests} shown here: the examples plus public edge, boundary and regression tests. `
      + "Hidden tests weren't run, and this check ran in your browser, so it isn't verified acceptance."
    : `Passed the ${tests} shown here. Hidden tests weren't run, so this isn't full acceptance.`;
}

/**
 * @param paramNames names for each argument (shown as "name =" labels)
 * @param caseArgs   raw argument values per case
 * @param labels     name of each case ("Case 1", "Custom 1", ...)
 * @param scope      what this browser-side run covered (never the full suite)
 */
export function renderRunResult(
  container: HTMLElement, result: RunResult, paramNames: string[], caseArgs: string[][], labels: string[] = [],
  scope: LocalRunScope = 'EXAMPLES_ONLY'
): void {
  const good = result.verdict === 'Accepted';
  const neutral = ['Not Supported', 'Runner Unavailable', 'Finished'].includes(result.verdict);
  const head = el('div', 'run-head');
  // Anything outside the allowed scopes (e.g. a forged 'FULL_SUITE') is treated as the narrowest one
  const safeScope: LocalRunScope = scope === 'PUBLIC_SUITE' ? 'PUBLIC_SUITE' : 'EXAMPLES_ONLY';
  head.append(el('span', `run-verdict ${good ? 'ok' : neutral ? 'info' : 'bad'}`, runVerdictLabel(result, safeScope)));
  if (result.runtimeMs != null) head.appendChild(el('span', 'run-runtime', `Runtime: ${result.runtimeMs} ms`));
  const nodes: HTMLElement[] = [head];
  const note = runScopeNote(result, safeScope);
  if (note) nodes.push(el('p', 'run-info', note));

  if (result.cases.length === 0) {
    if (result.message) nodes.push(el('pre', neutral ? 'run-info' : 'run-error', result.message));
    container.replaceChildren(...nodes);
    return;
  }

  // A crash in one case: LeetCode shows the error above the case details
  if (result.verdict === 'Runtime Error' && result.message) nodes.push(el('pre', 'run-error', result.message));

  if (result.verdict === 'Finished' && result.message) nodes.push(el('pre', 'run-info', result.message));

  const chips = el('div', 'case-chips');
  const detail = el('div', 'run-detail');
  const select = (index: number) => {
    Array.from(chips.children).forEach((c, i) => c.classList.toggle('active', i === index));
    const c = result.cases[index];
    const blocks: HTMLElement[] = [el('div', 'tc-label', 'Input')];
    (caseArgs[index] ?? [c.input]).forEach((value, j) => {
      const block = el('div', 'tc-value run-arg');
      if (paramNames[j]) block.appendChild(el('div', 'run-arg-name', `${paramNames[j]} =`));
      block.appendChild(el('code', undefined, value));
      blocks.push(block);
    });
    if (c.stdout) blocks.push(el('div', 'tc-label', 'Stdout'), el('pre', 'tc-value run-stdout', c.stdout.replace(/\n$/, '')));
    if (c.error) {
      blocks.push(el('div', 'tc-label', 'Error'), el('pre', 'run-error', c.error));
    } else {
      const output = el('code', `tc-value${c.passed === false ? ' mismatch' : ''}`, c.output ?? '');
      blocks.push(el('div', 'tc-label', 'Output'), output);
      blocks.push(el('div', 'tc-label', 'Expected'), el('code', 'tc-value', c.expected || (labels[index]?.startsWith('Custom') ? '(your own case: nothing to compare with)' : '(not stated in the problem)')));
    }
    detail.replaceChildren(...blocks);
  };
  result.cases.forEach((c, i) => {
    const chip = el('button', 'case-chip');
    // A symbol and a spoken status as well as a color
    const [state, symbol, spoken] = c.passed === true ? ['pass', '✓', 'passed'] : c.passed === false ? ['fail', '✗', 'failed'] : c.uncertain ? ['unknown', '?', "couldn't be checked"] : ['unknown', '•', 'not checked'];
    const mark = el('span', `case-mark ${state}`, symbol);
    mark.setAttribute('aria-hidden', 'true');
    chip.append(mark, document.createTextNode(labels[i] ?? `Case ${i + 1}`), el('span', 'sr-only', `, ${spoken}`));
    chip.addEventListener('click', () => select(i));
    chips.appendChild(chip);
  });
  const firstFailing = result.cases.findIndex(c => c.passed === false);
  select(firstFailing >= 0 ? firstFailing : 0);
  nodes.push(chips, detail);
  container.replaceChildren(...nodes);
}

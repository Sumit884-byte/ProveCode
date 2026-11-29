// ============================================================================
// Test Result panel: verdict + runtime, per-case tabs with pass/fail dots,
// and Input / Output / Expected / Stdout blocks (or the error output).
// ============================================================================

import type { RunResult } from "./run";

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
 * @param paramNames names for each argument (shown as "name =" labels)
 * @param caseArgs   raw argument values per case
 * @param labels     name of each case ("Case 1", "Custom 1", ...)
 */
export function renderRunResult(container: HTMLElement, result: RunResult, paramNames: string[], caseArgs: string[][], labels: string[] = []): void {
  const good = result.verdict === 'Accepted';
  const neutral = ['Not Supported', 'Runner Unavailable', 'Finished'].includes(result.verdict);
  const head = el('div', 'run-head');
  head.append(el('span', `run-verdict ${good ? 'ok' : neutral ? 'info' : 'bad'}`, result.verdict));
  if (result.runtimeMs != null) head.appendChild(el('span', 'run-runtime', `Runtime: ${result.runtimeMs} ms`));
  const nodes: HTMLElement[] = [head];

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

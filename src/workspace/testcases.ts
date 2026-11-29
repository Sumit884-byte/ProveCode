// ============================================================================
// Testcase console: the problem's examples plus the learner's own cases.
// Custom cases are checked before they run and are never used by Submit.
// ============================================================================

import type { TestCase } from '../contracts';
import { loadCustomCases, saveCustomCases } from '../learner/drafts';
import { unsupportedReason } from '../runner/harness';
import { validateCase } from '../runner/validateInput';
import { el } from '../ui/dom';
import { ActiveProblem, paramNames, storageKey } from './problem';
import { activateTab } from './problemView';
import { showView } from './views';

const MAX_CUSTOM = 5;

export interface RunCases {
  testCases: TestCase[];
  caseArgs: string[][];
  labels: string[];
}

export class TestcasePanel {
  private problem: ActiveProblem | null = null;
  private custom: string[][] = [];
  private selected = 0;
  private readonly chips = document.getElementById('caseChips')!;
  private readonly detail = document.getElementById('caseDetail')!;

  show(problem: ActiveProblem): void {
    this.problem = problem;
    const params = paramNames(problem).length;
    this.custom = this.canAdd() ? loadCustomCases(storageKey(problem)).filter(c => c.length === params).slice(0, MAX_CUSTOM) : [];
    this.selected = 0;
    this.render();
  }

  /**
   * Every case to run, or null if a custom one is invalid. In that case it's
   * selected, with its errors shown and the first bad field focused.
   */
  casesToRun(): RunCases | null {
    const problem = this.problem!;
    const bad = this.custom.findIndex(args => validateCase(problem.meta!, args).some(Boolean));
    if (bad >= 0) {
      this.selected = problem.testCases.length + bad;
      this.render();
      activateTab('ctab', 'testcase');
      showView('tests', true);
      this.detail.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return null;
    }
    return {
      testCases: [
        ...problem.testCases,
        ...this.custom.map((args, i) => ({ id: `custom-${i + 1}`, input: args.join('\n'), expectedOutput: '' }))
      ],
      caseArgs: [...problem.caseArgs, ...this.custom],
      labels: [...problem.testCases.map((_, i) => `Case ${i + 1}`), ...this.custom.map((_, i) => `Custom ${i + 1}`)]
    };
  }

  /** Custom cases need a signature the runner can call, in at least one language. */
  private canAdd(): boolean {
    return !!this.problem && unsupportedReason('javascript', this.problem.meta) === null;
  }

  private save(): void {
    saveCustomCases(storageKey(this.problem!), this.custom);
  }

  private render(): void {
    const { testCases, caseArgs } = this.problem!;
    const chip = (label: string, index: number) => {
      const button = el('button', `case-chip${index === this.selected ? ' active' : ''}`, label);
      button.setAttribute('aria-pressed', String(index === this.selected));
      button.addEventListener('click', () => { this.selected = index; this.render(); });
      return button;
    };
    const chips = [
      ...testCases.map((_, i) => chip(`Case ${i + 1}`, i)),
      ...this.custom.map((_, i) => chip(`Custom ${i + 1}`, testCases.length + i))
    ];
    if (this.canAdd() && this.custom.length < MAX_CUSTOM) {
      const add = el('button', 'case-chip', '+');
      add.title = 'Add your own testcase';
      add.setAttribute('aria-label', 'Add your own testcase');
      add.addEventListener('click', () => {
        // Start from the selected case, so there's a valid input to edit
        const source = this.custom[this.selected - testCases.length] ?? caseArgs[this.selected]
          ?? paramNames(this.problem!).map(() => '');
        this.custom.push([...source]);
        this.selected = testCases.length + this.custom.length - 1;
        this.save();
        this.render();
        this.detail.querySelector('textarea')?.focus();
      });
      chips.push(add);
    }
    this.chips.replaceChildren(...chips);

    if (this.selected >= testCases.length && this.custom.length) this.renderCustom(this.selected - testCases.length);
    else if (testCases.length) this.renderExample(testCases[this.selected]);
    else this.detail.replaceChildren(el('p', 'empty', 'No example testcases for this problem.'));
  }

  private renderExample(tc: TestCase): void {
    const rows: HTMLElement[] = [];
    if (this.problem!.leetcode) {
      // "name = value" lines, one per parameter
      tc.input.split('\n').forEach(line => {
        const eq = line.indexOf(' = ');
        rows.push(el('div', 'tc-label', eq > 0 ? `${line.slice(0, eq)} =` : 'Input'));
        rows.push(el('code', 'tc-value', eq > 0 ? line.slice(eq + 3) : line));
      });
    } else {
      rows.push(el('div', 'tc-label', 'arr ='), el('code', 'tc-value', tc.input));
    }
    rows.push(el('div', 'tc-label', 'Expected ='), el('code', 'tc-value', tc.expectedOutput || '—'));
    this.detail.replaceChildren(...rows);
  }

  private renderCustom(index: number): void {
    const args = this.custom[index];
    const meta = this.problem!.meta!;
    const fields = paramNames(this.problem!).map((name, i) => {
      const label = el('label', 'tc-label', `${name} =`) as HTMLLabelElement;
      const input = el('textarea', 'tc-value tc-input') as HTMLTextAreaElement;
      input.id = `customCase${i}`;
      label.htmlFor = input.id;
      input.rows = Math.min(4, (args[i] ?? '').split('\n').length);
      input.spellcheck = false;
      input.value = args[i] ?? '';
      const error = el('div', 'tc-error');
      error.id = `customCaseError${i}`;
      input.setAttribute('aria-describedby', error.id);
      input.addEventListener('input', () => {
        args[i] = input.value;
        this.save();
        check();
      });
      return { label, input, error };
    });
    const check = () => validateCase(meta, args).forEach((message, i) => {
      if (!fields[i]) return;
      fields[i].error.textContent = message ?? '';
      fields[i].input.setAttribute('aria-invalid', String(!!message));
    });
    check();

    const remove = el('button', 'link-btn', 'Remove this testcase');
    remove.addEventListener('click', () => {
      this.custom.splice(index, 1);
      this.selected = Math.max(0, this.selected - 1);
      this.save();
      this.render();
    });
    this.detail.replaceChildren(
      ...fields.flatMap(f => [f.label, f.input, f.error]),
      el('p', 'empty', 'Run shows the output for your own cases. Submit only uses the examples.'),
      remove
    );
  }
}

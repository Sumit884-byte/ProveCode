// ============================================================================
// Answer forms below the editor, for the Bug Hunt (pick a line, fix it and
// explain it) and the Boss Round (predict your own code's output).
// ============================================================================

import { el } from '../ui/dom';
import type { FailingCase } from './failingCaseExperiment';

const MIN_EXPLANATION = 15;

export interface HuntAnswer {
  line: number;
  fix: string;
  explanation: string;
}

export class ChallengePanel {
  private readonly root = document.getElementById('challengePanel')!;
  private readonly picked: any;
  private pickLine: ((line: number) => void) | null = null;

  constructor(private editor: any) {
    this.picked = editor.createDecorationsCollection([]);
    editor.onMouseDown((e: any) => {
      const line = e.target?.position?.lineNumber;
      if (line) this.pickLine?.(line);
    });
  }

  /**
   * @param privacyNote where the explanation may be sent, if anywhere
   * @param failingCase the test the bug breaks, or null to keep it hidden
   */
  showHunt(privacyNote: string, failingCase: FailingCase | null, onSubmit: (answer: HuntAnswer) => void, onGiveUp: () => void): void {
    const model = this.editor.getModel();
    const line = field('input', 'huntLine', 'Broken line') as Field<HTMLInputElement>;
    line.input.type = 'number';
    line.input.min = '1';
    line.input.max = String(model.getLineCount());
    line.input.placeholder = 'Line';
    const fix = field('input', 'huntFix', 'Your fix for that line') as Field<HTMLInputElement>;
    fix.input.autocomplete = 'off';
    fix.input.spellcheck = false;
    fix.input.disabled = true;
    const explanation = field('textarea', 'huntWhy', 'What was wrong, and why?') as Field<HTMLTextAreaElement>;
    explanation.input.rows = 2;

    const choose = (number: number) => {
      const valid = Number.isInteger(number) && number >= 1 && number <= model.getLineCount();
      fix.input.disabled = !valid;
      fix.input.value = valid ? model.getLineContent(number) : '';
      this.picked.set(valid ? [{
        range: { startLineNumber: number, startColumn: 1, endLineNumber: number, endColumn: 1 },
        options: { isWholeLine: true, className: 'picked-line', linesDecorationsClassName: 'picked-line-mark' }
      }] : []);
    };
    this.pickLine = number => {
      if (line.input.value === String(number)) return; // keep a fix in progress
      line.input.value = String(number);
      choose(number);
    };
    line.input.addEventListener('input', () => choose(Number(line.input.value)));

    const top = el('div', 'challenge-row');
    top.append(line.box, fix.box);
    this.show('Find the bug', `Pick the broken line, fix it, and say what was wrong. Your fix has to pass the tests.${privacyNote}`,
      [...(failingCase ? [failingCaseBox(failingCase)] : []), top, explanation.box], 'Submit answer', 'Give up', () => {
        if (fix.input.disabled) return [line.input, 'Pick a line: click it in the code or enter its number.'];
        if (fix.input.value === model.getLineContent(Number(line.input.value))) return [fix.input, 'Change the line to fix it.'];
        if (explanation.input.value.trim().length < MIN_EXPLANATION) {
          return [explanation.input, `Explain it in at least ${MIN_EXPLANATION} characters.`];
        }
        onSubmit({ line: Number(line.input.value), fix: fix.input.value, explanation: explanation.input.value.trim() });
        return null;
      }, onGiveUp);
  }

  showBoss(question: string, input: string, onSubmit: (answer: string) => void, onSkip: () => void): void {
    const answer = field('input', 'bossAnswer', 'Output') as Field<HTMLInputElement>;
    answer.input.autocomplete = 'off';
    answer.input.spellcheck = false;
    answer.input.placeholder = 'For example: 5, [1,2] or "abc"';
    this.show(`Boss Round: ${question}`,
      "Work it out without running the code. The input is made up, so it may not fit the problem's limits: what counts is what your code does.",
      [el('pre', 'challenge-input', input), answer.box], 'Submit answer', 'Skip', () => {
        if (!answer.input.value.trim()) return [answer.input, 'Enter the output.'];
        onSubmit(answer.input.value);
        return null;
      }, onSkip);
    answer.input.focus({ preventScroll: true });
  }

  hide(): void {
    this.pickLine = null;
    this.picked.clear();
    this.root.hidden = true;
    this.root.replaceChildren();
    document.querySelector('.code-panel')!.classList.remove('has-challenge');
  }

  /** @param submit returns the field to fix and why, or null once the answer is accepted */
  private show(
    title: string, help: string, body: HTMLElement[], submitLabel: string, quitLabel: string,
    submit: () => [HTMLElement, string] | null, onQuit: () => void
  ): void {
    const form = el('form', 'challenge-form') as HTMLFormElement;
    form.noValidate = true; // errors are shown in the form instead
    const error = el('div', 'tc-error');
    error.setAttribute('role', 'alert');
    const send = el('button', 'challenge-submit', submitLabel) as HTMLButtonElement;
    send.type = 'submit';
    const quit = el('button', 'link-btn', quitLabel) as HTMLButtonElement;
    quit.type = 'button';
    quit.addEventListener('click', onQuit);
    const buttons = el('div', 'challenge-actions');
    buttons.append(send, quit);
    form.append(el('h2', 'challenge-title', title), el('p', 'challenge-help', help), ...body, error, buttons);
    form.addEventListener('submit', e => {
      e.preventDefault();
      const problem = submit();
      if (!problem) return;
      error.textContent = problem[1];
      problem[0].focus();
    });
    this.root.replaceChildren(form);
    this.root.hidden = false;
    document.querySelector('.code-panel')!.classList.add('has-challenge');
  }
}

/** Kept short so the submit button stays in view, as it is without the case. */
function failingCaseBox(failing: FailingCase): HTMLElement {
  return el('pre', 'challenge-input challenge-failing-case',
    `Failing test: ${failing.input.replace(/\n/g, ', ')}   Expected: ${failing.expectedOutput}   Actual: ${failing.actualOutput}`);
}

interface Field<T extends HTMLElement> {
  box: HTMLElement;
  input: T;
}

function field(tag: 'input' | 'textarea', id: string, label: string): Field<HTMLElement> {
  const box = el('div', 'challenge-field');
  const name = el('label', 'tc-label', label) as HTMLLabelElement;
  name.htmlFor = id;
  const input = el(tag, 'tc-value tc-input');
  input.id = id;
  box.append(name, input);
  return { box, input };
}

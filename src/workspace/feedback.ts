// ============================================================================
// Learner feedback: hints (toast + Hints tab) and Bug Hunt / Boss Round
// verdicts (Test Result panel + Submissions tab).
// ============================================================================

import type { ChallengeVerdict } from '../contracts';
import { el, revealPanel } from '../ui/dom';
import { activateTab } from './problemView';

/** Show a short-lived message (status, errors) without logging it anywhere. */
export function showNotice(text: string): void {
  const toast = el('div', 'toast', text);
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 5000);
}

/** Show a hint as a toast and add it to the Hints tab. */
export function showHint(hintText: string): void {
  showNotice(hintText);

  const list = document.getElementById('hintList');
  if (list) {
    list.querySelector('.empty')?.remove();
    const item = el('div', 'hint-item');
    item.appendChild(el('div', 'hint-meta', `Hint ${list.children.length + 1}`));
    item.appendChild(el('div', undefined, hintText));
    list.appendChild(item);
  }
}

/** Show a challenge verdict in Test Result and log it under Submissions. */
export function showVerdict(title: string, verdict: ChallengeVerdict, feedback: string, meta: string): void {
  const body = document.getElementById('resultBody');
  if (body) {
    body.replaceChildren(
      el('div', `result-verdict ${verdict}`, verdict === 'PROVEN' ? 'Proven' : 'Not Yet'),
      el('div', 'result-meta', `${title} · ${meta}`),
      el('div', 'result-feedback', feedback)
    );
  }
  activateTab('ctab', 'result');
  revealPanel('.console-panel');

  const list = document.getElementById('submissionList');
  if (list) {
    list.querySelector('.empty')?.remove();
    const item = el('div', 'hint-item');
    item.appendChild(el('div', 'hint-meta', `${new Date().toLocaleTimeString()} · ${title}`));
    item.appendChild(el('div', `result-verdict ${verdict}`, verdict === 'PROVEN' ? 'Proven' : 'Not Yet'));
    list.prepend(item);
  }
}

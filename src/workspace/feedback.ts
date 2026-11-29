// ============================================================================
// Learner feedback: hints (toast + Hints tab) and Bug Hunt / Boss Round
// verdicts (Test Result panel).
// ============================================================================

import type { ChallengeVerdict } from '../contracts';
import { el } from '../ui/dom';
import { activateTab } from './problemView';
import { showView } from './views';

/** Tell screen readers, without moving focus. */
export function announce(text: string): void {
  document.getElementById('liveStatus')!.textContent = text;
}

/** Show a short-lived message (status, errors) without logging it anywhere. Replaces the last one. */
export function showNotice(text: string): void {
  document.querySelectorAll('.toast').forEach(old => old.remove());
  announce(text);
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

/** Show a challenge verdict in Test Result. */
export function showVerdict(title: string, verdict: ChallengeVerdict, feedback: string, meta: string,
  action?: { label: string; run: () => void }
): void {
  const body = document.getElementById('resultBody');
  if (body) {
    body.replaceChildren(
      el('div', `result-verdict ${verdict}`, verdict === 'PROVEN' ? 'Proven' : 'Not Yet'),
      el('div', 'result-meta', `${title} · ${meta}`),
      el('div', 'result-feedback', feedback)
    );
    if (action) {
      const button = el('button', 'challenge-submit result-action', action.label);
      button.addEventListener('click', action.run);
      body.appendChild(button);
    }
  }
  announce(`${title}: ${verdict === 'PROVEN' ? 'Proven' : 'Not Yet'}. ${feedback}`);
  activateTab('ctab', 'result');
  showView('tests', true);
}

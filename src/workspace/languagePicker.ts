// ============================================================================
// Language button + popover menu in the code panel toolbar.
// ============================================================================

import type { SupportedLanguage } from '../contracts';
import { el } from '../ui/dom';
import { showMenu } from '../ui/menu';

export const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  cpp: 'C++', java: 'Java', python: 'Python3', javascript: 'JavaScript', typescript: 'TypeScript'
};

/**
 * @param current returns the selected language
 * @param onPick  called with a newly picked language; return false to cancel
 *   (e.g. the learner declined to replace their code)
 */
export function createLanguagePicker(
  slot: HTMLElement,
  current: () => SupportedLanguage,
  onPick: (language: SupportedLanguage) => boolean
): void {
  const btn = el('button', 'lang-btn');
  btn.id = 'langBtn';
  btn.setAttribute('aria-haspopup', 'menu');
  btn.setAttribute('aria-label', 'Change language');
  const label = el('span', undefined, LANGUAGE_LABELS[current()]);
  btn.appendChild(label);
  btn.insertAdjacentHTML('beforeend',
    '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>');

  btn.addEventListener('click', () => showMenu(btn,
    (Object.keys(LANGUAGE_LABELS) as SupportedLanguage[]).map(lang => ({
      label: LANGUAGE_LABELS[lang], value: lang, checked: lang === current()
    })),
    newLang => {
      if (newLang === current()) return;
      if (onPick(newLang)) label.textContent = LANGUAGE_LABELS[newLang];
    },
    { label: 'Language', columnSize: 8 }));
  slot.appendChild(btn);
}

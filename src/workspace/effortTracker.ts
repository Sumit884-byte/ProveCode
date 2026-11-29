// ============================================================================
// Counts how code is entered: characters typed and pasted, and how often the
// learner leaves the tab. The text itself is never stored.
// ============================================================================

import type { SupportedLanguage } from '../contracts';
import { Effort, loadEffort, saveEffort } from '../learner/attempts';

/** Shorter pastes (a name, a bracket) count as typing. */
const MIN_PASTE = 30;

/** @param target the problem and language being worked on, or null if none is */
export function trackEffort(editor: any, target: () => { slug: string; language: SupportedLanguage } | null): void {
  const update = (change: (effort: Effort) => void) => {
    const current = target();
    if (!current) return;
    const effort = loadEffort(current.slug, current.language);
    change(effort);
    saveEffort(current.slug, current.language, effort);
  };

  // Code moved around with copy or cut in this editor isn't from elsewhere.
  // Kept only in memory, until the page closes.
  let ownText = '';
  const rememberOwn = () => {
    if (!editor.hasTextFocus()) return;
    const selection = editor.getSelection();
    const model = editor.getModel();
    // With nothing selected, Monaco copies the whole line
    ownText = selection.isEmpty() ? model.getLineContent(selection.startLineNumber) : model.getValueInRange(selection);
  };
  document.addEventListener('copy', rememberOwn, true);
  document.addEventListener('cut', rememberOwn, true);

  editor.onDidChangeModelContent((e: any) => {
    if (e.isFlush || e.isUndoing || e.isRedoing) return; // set by the app, or not new text
    const added = e.changes.reduce((sum: number, change: any) => sum + change.text.length, 0);
    if (added) update(effort => { effort.typedChars += added; });
  });

  // Fires after the change above, which counted the paste as typing: move it
  editor.onDidPaste((e: any) => {
    const text: string = editor.getModel().getValueInRange(e.range);
    const trimmed = text.trim();
    if (trimmed.length < MIN_PASTE || (ownText.trim() && trimmed === ownText.trim())) return;
    update(effort => {
      effort.typedChars = Math.max(0, effort.typedChars - text.length);
      effort.pastedChars += text.length;
    });
  });

  // Opening one of the app's own links isn't leaving to look for an answer
  let ownLinkAt = -Infinity;
  document.addEventListener('click', e => {
    if ((e.target as Element | null)?.closest?.('a[target="_blank"]')) ownLinkAt = performance.now();
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    const openedOwnLink = performance.now() - ownLinkAt < 2000;
    ownLinkAt = -Infinity;
    if (!openedOwnLink) update(effort => { effort.tabSwitches++; });
  });
}

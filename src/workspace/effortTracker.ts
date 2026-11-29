// ============================================================================
// Counts how code is entered: characters typed and pasted, and how often the
// learner leaves the tab. The text itself is never stored.
// ============================================================================

import type { SupportedLanguage } from '../contracts';
import { Effort, loadEffort, saveEffort } from '../learner/attempts';

/** Shorter pastes (a name, a bracket) count as typing. */
const MIN_PASTE = 30;

/**
 * @param target  the problem and language being worked on, or null if none is
 * @param isStart whether this code is a fresh start (empty or the starter code)
 */
export function trackEffort(
  editor: any, target: () => { slug: string; language: SupportedLanguage } | null, isStart: (code: string) => boolean
): void {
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

  // Starting over (an empty editor or the starter code) clears the counts. If
  // the old code then comes back by undo or paste, so do its counts; otherwise
  // clearing and restoring pasted code would make it look typed. Like ownText,
  // this code is only kept in memory.
  let longest = ''; // longest version since the counts last started
  let cleared: { key: string; code: string; typedChars: number; pastedChars: number } | null = null;
  const keyOf = (t: { slug: string; language: SupportedLanguage }) => `${t.slug}:${t.language}`;

  const restoreIfReturned = (text: string) => {
    const current = target();
    const returned = text.trim();
    if (!cleared || !current || cleared.key !== keyOf(current) || returned.length < MIN_PASTE) return;
    if (!cleared.code.includes(returned) && !returned.includes(cleared.code)) return;
    const { typedChars, pastedChars } = cleared;
    cleared = null;
    update(effort => {
      effort.typedChars += typedChars;
      effort.pastedChars += pastedChars;
    });
  };

  editor.onDidChangeModelContent((e: any) => {
    const code: string = editor.getValue();
    if (e.isFlush) { // set by the app: a problem, language, reset or challenge
      longest = code;
      return;
    }
    const current = target();
    if (!current) return;

    const undone = e.isUndoing || e.isRedoing;
    const added = e.changes.reduce((sum: number, change: any) => sum + change.text.length, 0);
    if (added && !undone) update(effort => { effort.typedChars += added; });

    if (isStart(code)) {
      const { typedChars, pastedChars } = loadEffort(current.slug, current.language);
      if (typedChars + pastedChars > 0) {
        const key = keyOf(current);
        // Clearing something short keeps the longer code cleared before it
        if (cleared?.key !== key || longest.trim().length >= MIN_PASTE) {
          cleared = { key, code: longest.trim(), typedChars, pastedChars };
        }
        update(effort => { effort.typedChars = effort.pastedChars = 0; });
      }
      longest = '';
    } else {
      if (undone) restoreIfReturned(code);
      if (code.length > longest.length) longest = code;
    }
  });

  // Fires after the change above, which counted the paste as typing
  editor.onDidPaste((e: any) => {
    const text: string = editor.getModel().getValueInRange(e.range);
    const trimmed = text.trim();
    const own = trimmed !== '' && trimmed === ownText.trim();
    if (!own && trimmed.length < MIN_PASTE) return;
    update(effort => {
      effort.typedChars = Math.max(0, effort.typedChars - text.length);
      if (!own) effort.pastedChars += text.length; // own code was counted when first entered
    });
    if (own) restoreIfReturned(text);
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

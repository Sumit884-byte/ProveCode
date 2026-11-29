// ============================================================================
// Submissions tab: past attempts at this problem, with the code submitted.
// ============================================================================

import type { Submission } from '../learner/submissions';
import { el } from '../ui/dom';
import { LANGUAGE_LABELS } from './languagePicker';

/** @param onRestore put an attempt's code back in the editor */
export function renderSubmissions(submissions: Submission[], onRestore: (submission: Submission) => void): void {
  const list = document.getElementById('submissionList')!;
  if (!submissions.length) {
    list.replaceChildren(el('p', 'empty', 'No submissions yet.'));
    return;
  }
  list.replaceChildren(...submissions.map(submission => {
    const item = el('details', 'hint-item');
    const summary = el('summary');
    summary.append(
      el('span', `submission-verdict ${submission.passed ? 'ok' : 'bad'}`, submission.verdict),
      el('span', 'hint-meta', `${submission.kind} · ${LANGUAGE_LABELS[submission.language]} · ${new Date(submission.at).toLocaleString()}`)
    );
    const restore = el('button', 'link-btn', 'Restore this code');
    restore.addEventListener('click', () => onRestore(submission));
    item.append(summary, el('pre', 'submission-code', submission.code), restore);
    return item;
  }));
}

import { getNumber } from '../flags';

/** Bug Hunt time limit from the bug_hunt_seconds remote config (default 90). */
export function bugHuntSeconds(): number {
  return Math.round(getNumber('bug_hunt_seconds', 15, 600));
}

/** Keep copy that mentions the time limit ([data-bug-hunt-seconds]) in sync with the flag. */
export function applyBugHuntCopy(): void {
  const seconds = String(bugHuntSeconds());
  document.querySelectorAll('[data-bug-hunt-seconds]').forEach(node => { node.textContent = seconds; });
}

// ============================================================================
// Proven Mastery Summary Card
//
// Shown in the Test Result panel whenever a learner completes a Bug Hunt or
// Boss Round with verdict "PROVEN". Displays time taken, AI verification
// source, and a Copy Proof Badge button.
//
// Also exposes renderDemoSolutionButton() which adds a subtle "Load Working
// Solution" button on the demo problem so hackathon judges can step through
// the full Run → Submit → Bug Hunt → Proven flow in seconds.
// ============================================================================

import type { ChallengeVerdict, InferenceRuntime } from '../contracts';
import { el } from '../ui/dom';
import { DEMO_SLUG } from './problem';

// ─── Runtime source label ────────────────────────────────────────────────────

const RUNTIME_SHORT: Record<InferenceRuntime, string> = {
  ON_DEVICE_NANO: 'Gemini Nano (On-Device)',
  CLOUD_GEMINI: 'Cloud Gemini',
  LOCAL_CHECKS: 'Built-in rules (no AI)',
};

// ─── Badge text builder ──────────────────────────────────────────────────────

function buildBadgeText(
  problemTitle: string,
  challengeKind: string,
  timeTakenSec: number,
  runtime: InferenceRuntime,
): string {
  const mins = Math.floor(timeTakenSec / 60);
  const secs = Math.round(timeTakenSec % 60);
  const timeStr = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
  return [
    `✅ ProveCode – Proven Mastery`,
    `Problem: ${problemTitle}`,
    `Challenge: ${challengeKind}`,
    `Time: ${timeStr}`,
    `Verified by: ${RUNTIME_SHORT[runtime]}`,
    `Timestamp: ${new Date().toISOString()}`,
  ].join('\n');
}

// ─── Main card renderer ──────────────────────────────────────────────────────

export interface MasteryCardOptions {
  problemTitle: string;
  challengeKind: 'Bug Hunt' | 'Boss Round';
  timeTakenSec: number;
  runtime: InferenceRuntime;
  verdict: ChallengeVerdict;
}

/**
 * Render the Proven Mastery summary card into `container`.
 * No-op if verdict is not PROVEN.
 */
export function renderMasteryCard(container: HTMLElement, opts: MasteryCardOptions): void {
  if (opts.verdict !== 'PROVEN') return;

  const card = el('div', 'mastery-card');

  const title = el('div', 'mastery-card-title');
  title.innerHTML = '🏆 Proven Mastery';
  card.append(title);

  const mins = Math.floor(opts.timeTakenSec / 60);
  const secs = Math.round(opts.timeTakenSec % 60);
  const timeStr = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;

  const row = el('div', 'mastery-card-row');

  const statTime = el('div', 'mastery-stat');
  statTime.append(el('span', 'mastery-stat-label', 'Time taken'));
  statTime.append(el('span', 'mastery-stat-val', timeStr));

  const statRuntime = el('div', 'mastery-stat');
  statRuntime.append(el('span', 'mastery-stat-label', 'Verified by'));
  statRuntime.append(el('span', 'mastery-stat-val', RUNTIME_SHORT[opts.runtime]));

  const statKind = el('div', 'mastery-stat');
  statKind.append(el('span', 'mastery-stat-label', 'Challenge'));
  statKind.append(el('span', 'mastery-stat-val', opts.challengeKind));

  row.append(statTime, statRuntime, statKind);
  card.append(row);

  // Copy Proof Badge button
  const actions = el('div', 'mastery-card-actions');
  const copyBtn = el('button', 'copy-badge-btn', '📋 Copy Proof Badge') as HTMLButtonElement;
  copyBtn.type = 'button';
  copyBtn.addEventListener('click', async () => {
    const badge = buildBadgeText(opts.problemTitle, opts.challengeKind, opts.timeTakenSec, opts.runtime);
    try {
      await navigator.clipboard.writeText(badge);
      copyBtn.textContent = '✅ Copied!';
      setTimeout(() => { copyBtn.textContent = '📋 Copy Proof Badge'; }, 2500);
    } catch {
      // Fallback: select a temporary textarea
      const ta = document.createElement('textarea');
      ta.value = badge;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      copyBtn.textContent = '✅ Copied!';
      setTimeout(() => { copyBtn.textContent = '📋 Copy Proof Badge'; }, 2500);
    }
  });
  actions.append(copyBtn);
  card.append(actions);

  container.append(card);
}

// ─── Demo "Load Working Solution" button ─────────────────────────────────────

/**
 * Append a subtle "Load Working Solution" button to the hints panel
 * when the current problem is the demo. This lets hackathon judges
 * go through the full Run → Submit → Bug Hunt → Proven flow in seconds.
 *
 * @param currentSlug   - The slug of the currently loaded problem
 * @param onLoad        - Callback that sets the working solution code in the editor
 */
export function renderDemoSolutionButton(
  currentSlug: string,
  onLoad: (code: string) => void,
): void {
  if (currentSlug !== DEMO_SLUG) return;

  const container = document.getElementById('problemHints');
  if (!container) return;

  // Avoid duplicates
  if (container.querySelector('.demo-solution-btn')) return;

  const workingSolution = `function findMax(arr: number[]): number {
  let max = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > max) {
      max = arr[i];
    }
  }
  return max;
}`;

  const btn = el('button', 'demo-solution-btn', '🚀 Load Working Solution') as HTMLButtonElement;
  btn.type = 'button';
  btn.title = 'Load a correct solution to test the full Run → Submit → Bug Hunt → Proven flow';
  btn.addEventListener('click', () => {
    onLoad(workingSolution);
    btn.textContent = '✅ Loaded — now click Submit!';
    btn.disabled = true;
    setTimeout(() => {
      btn.textContent = '🚀 Load Working Solution';
      btn.disabled = false;
    }, 4000);
  });

  container.prepend(btn);
}

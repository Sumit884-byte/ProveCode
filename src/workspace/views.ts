// ============================================================================
// Tablet/phone layout: one view at a time (Problem, Code or Tests), each
// keeping its own scroll position. On desktop every panel is visible and
// the switch is hidden.
// ============================================================================

import { isStackedLayout } from '../ui/dom';

export type WorkspaceView = 'problem' | 'code' | 'tests';

const scrollPositions: Partial<Record<WorkspaceView, number>> = {};

const workspace = () => document.querySelector<HTMLElement>('.workspace')!;

/** @param fromTop start at the top instead of where the learner left off */
export function showView(view: WorkspaceView, fromTop = false): void {
  const current = workspace().dataset.view as WorkspaceView;
  if (isStackedLayout()) scrollPositions[current] = window.scrollY;
  workspace().dataset.view = view;
  document.querySelectorAll<HTMLElement>('.view-switch [data-view]').forEach(button =>
    button.setAttribute('aria-pressed', String(button.dataset.view === view)));
  if (isStackedLayout()) window.scrollTo(0, fromTop ? 0 : scrollPositions[view] ?? 0);
}

/** Back to the top of the Problem view, for a new problem. */
export function resetViews(): void {
  showView('problem', true);
  for (const view of ['problem', 'code', 'tests'] as const) delete scrollPositions[view];
}

export function setupViews(): void {
  document.querySelectorAll<HTMLElement>('.view-switch [data-view]').forEach(button =>
    button.addEventListener('click', () => showView(button.dataset.view as WorkspaceView)));
}

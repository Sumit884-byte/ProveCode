// ============================================================================
// Resizable workspace panels: drag a splitter (or focus it and use the arrow
// keys; Home/End for the limits, Enter or double-click to reset). Sizes are
// percentages kept in localStorage, and the CSS clamps them so no panel can
// become unusably small. The stacked tablet/phone layout hides the splitters.
// ============================================================================

const STORAGE_KEY = 'provecode.layout.v1';
const KEY_STEP = 2; // percentage points per arrow key press

interface Splitter {
  id: string;
  /** CSS variable on .workspace holding the resized panel's size. */
  cssVar: string;
  /** Panel the size applies to; the one on the other side takes the rest. */
  panel: string;
  axis: 'x' | 'y';
  /** 1 if the panel is before the splitter (grows with the pointer), -1 if after. */
  direction: 1 | -1;
}

const SPLITTERS: Splitter[] = [
  { id: 'colSplitter', cssVar: '--left-size', panel: '.col-left', axis: 'x', direction: 1 },
  { id: 'rowSplitter', cssVar: '--console-size', panel: '.console-panel', axis: 'y', direction: -1 }
];

function loadSizes(): Record<string, number> {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
}

export function setupSplitters(): void {
  const workspace = document.querySelector<HTMLElement>('.workspace')!;
  const sizes = loadSizes();

  const save = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sizes));
    } catch {
      /* storage full or disabled: sizes just won't persist */
    }
  };

  for (const { id, cssVar, panel: selector, axis, direction } of SPLITTERS) {
    const handle = document.getElementById(id)!;
    const panel = document.querySelector<HTMLElement>(selector)!;
    const length = (node: HTMLElement) => {
      const rect = node.getBoundingClientRect();
      return axis === 'x' ? rect.width : rect.height;
    };
    // Percentages resolve against the container's content box
    const available = () => {
      const parent = handle.parentElement!;
      const style = getComputedStyle(parent);
      return length(parent) - (axis === 'x'
        ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
        : parseFloat(style.paddingTop) + parseFloat(style.paddingBottom));
    };
    /** Size on screen, after the CSS limits. */
    const currentPercent = () => (length(panel) / available()) * 100;

    const announce = () => {
      if (available() > 0) handle.setAttribute('aria-valuenow', String(Math.round(currentPercent())));
    };
    const resize = (percent: number) => {
      workspace.style.setProperty(cssVar, `${Math.min(100, Math.max(0, percent))}%`);
      // Keep what the CSS limits allowed, so dragging back responds at once
      sizes[id] = currentPercent();
      announce();
    };
    const reset = () => {
      workspace.style.removeProperty(cssVar);
      delete sizes[id];
      announce();
      save();
    };

    const saved = sizes[id];
    if (typeof saved === 'number' && saved > 0 && saved < 100) workspace.style.setProperty(cssVar, `${saved}%`);
    // Also covers the workspace appearing after the catalog and window resizes
    new ResizeObserver(announce).observe(panel);

    handle.addEventListener('pointerdown', down => {
      if (down.button !== 0) return;
      down.preventDefault();
      handle.focus({ preventScroll: true });
      handle.setPointerCapture(down.pointerId);
      handle.classList.add('dragging');
      document.body.classList.add(`resizing-${axis}`);
      const position = (e: PointerEvent) => (axis === 'x' ? e.clientX : e.clientY);
      const from = position(down);
      const startLength = length(panel);
      let moved = false;

      const onMove = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        const delta = position(e) - from;
        if (!moved && delta === 0) return;
        moved = true;
        resize(((startLength + delta * direction) / available()) * 100);
      };
      const onEnd = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('lostpointercapture', onEnd);
        handle.classList.remove('dragging');
        document.body.classList.remove(`resizing-${axis}`);
        if (moved) save();
      };
      handle.addEventListener('pointermove', onMove);
      // Fires on release and on cancel
      handle.addEventListener('lostpointercapture', onEnd);
    });

    handle.addEventListener('dblclick', reset);
    handle.addEventListener('keydown', e => {
      // Leave combinations such as Ctrl/Cmd + Enter (Submit) alone
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const [back, forward] = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
      if (e.key === 'Enter') reset();
      else if (e.key === back) resize(currentPercent() - KEY_STEP * direction);
      else if (e.key === forward) resize(currentPercent() + KEY_STEP * direction);
      else if (e.key === 'Home') resize(0);
      else if (e.key === 'End') resize(100);
      else return;
      e.preventDefault();
      save();
    });
  }
}

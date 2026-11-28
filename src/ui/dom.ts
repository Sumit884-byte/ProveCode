/** Create an element with an optional class name and text content. */
export function el(tag: string, className?: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** True in the stacked tablet/phone layout, where panels can be off-screen. */
export function isStackedLayout(): boolean {
  return window.matchMedia('(max-width: 900px)').matches;
}

/** Scroll a workspace panel into view in the stacked layout. */
export function revealPanel(selector: string): void {
  if (isStackedLayout()) document.querySelector(selector)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

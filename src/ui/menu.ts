// ============================================================================
// Popover menu: anchored list (optionally multi-column) with a check mark on
// the selected item. Closes on outside click, Escape, or selection.
// Keyboard: arrows move, Enter/Space picks.
// ============================================================================

export interface MenuItem<T> {
  label: string;
  value: T;
  checked?: boolean;
}

export interface MenuOptions {
  /** Items per column; more items flow into additional columns. */
  columnSize?: number;
  align?: "left" | "right";
  label?: string;
}

let openMenu: { close: () => void } | null = null;

/** Close the open menu, if any (e.g. when the page changes). */
export function closeMenu(): void {
  openMenu?.close();
}

export function showMenu<T>(
  anchor: HTMLElement,
  items: MenuItem<T>[],
  onPick: (value: T) => void,
  options: MenuOptions = {}
): void {
  // Clicking the anchor of an already-open menu toggles it closed
  if (openMenu && anchor.getAttribute('aria-expanded') === 'true') {
    openMenu.close();
    return;
  }
  openMenu?.close();

  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  if (options.label) menu.setAttribute('aria-label', options.label);
  const perColumn = options.columnSize ?? items.length;
  menu.style.setProperty('--menu-rows', String(Math.max(1, Math.min(perColumn, items.length))));
  if (perColumn < items.length) menu.classList.add('menu-columns');

  const buttons = items.map(item => {
    const btn = document.createElement('button');
    btn.className = 'menu-item';
    btn.setAttribute('role', 'menuitemradio');
    btn.setAttribute('aria-checked', String(!!item.checked));
    btn.tabIndex = -1;
    const check = document.createElement('span');
    check.className = 'menu-check';
    check.innerHTML = item.checked
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>'
      : '';
    const text = document.createElement('span');
    text.textContent = item.label;
    btn.append(check, text);
    btn.addEventListener('click', () => {
      close();
      onPick(item.value);
    });
    menu.appendChild(btn);
    return btn;
  });

  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  let left = options.align === 'right' ? r.right - m.width : r.left;
  left = Math.max(8, Math.min(left, window.innerWidth - m.width - 8));
  let top = r.bottom + 6;
  if (top + m.height > window.innerHeight - 8 && r.top - m.height - 6 > 8) top = r.top - m.height - 6;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  anchor.setAttribute('aria-expanded', 'true');
  const focusIndex = Math.max(0, items.findIndex(i => i.checked));
  buttons[focusIndex]?.focus();

  const onKey = (e: KeyboardEvent) => {
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { close(); anchor.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); buttons[(i + 1) % buttons.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); buttons[(i - 1 + buttons.length) % buttons.length].focus(); }
    else if (e.key === 'ArrowRight' && i + perColumn < buttons.length) { e.preventDefault(); buttons[i + perColumn].focus(); }
    else if (e.key === 'ArrowLeft' && i - perColumn >= 0) { e.preventDefault(); buttons[i - perColumn].focus(); }
  };
  const onDown = (e: PointerEvent) => {
    if (!menu.contains(e.target as Node) && !anchor.contains(e.target as Node)) close();
  };
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('resize', close);

  function close(): void {
    menu.remove();
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('resize', close);
    if (openMenu?.close === close) openMenu = null;
  }
  openMenu = { close };
}

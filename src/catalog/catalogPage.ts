// ============================================================================
// Problem catalog (home page): topic chips, category pills, search, sort,
// difficulty filter, infinite problem table, daily-challenge calendar and
// the learner's progress ring.
// ============================================================================

import "./catalog.css";
import {
  DailyChallenge, Difficulty, ProblemFilters, ProblemSummary, SortField,
  fetchCounts, fetchDaily, fetchProblemList, fetchRandomSlug
} from "../leetcode/api";
import { onProgressChange, progressStats, progressStatus } from "../learner/progress";
import { mountAccount } from "../auth/clerk";
import { showMenu } from "../ui/menu";

const PAGE_SIZE = 50;

const TOPICS: [slug: string, name: string][] = [
  ["array", "Array"], ["string", "String"], ["hash-table", "Hash Table"], ["math", "Math"],
  ["dynamic-programming", "Dynamic Programming"], ["sorting", "Sorting"], ["greedy", "Greedy"],
  ["depth-first-search", "Depth-First Search"], ["binary-search", "Binary Search"], ["database", "Database"],
  ["matrix", "Matrix"], ["tree", "Tree"], ["breadth-first-search", "Breadth-First Search"],
  ["bit-manipulation", "Bit Manipulation"], ["two-pointers", "Two Pointers"], ["prefix-sum", "Prefix Sum"],
  ["heap-priority-queue", "Heap (Priority Queue)"], ["simulation", "Simulation"], ["graph", "Graph"],
  ["binary-tree", "Binary Tree"], ["stack", "Stack"], ["counting", "Counting"], ["sliding-window", "Sliding Window"],
  ["design", "Design"], ["backtracking", "Backtracking"], ["union-find", "Union Find"], ["linked-list", "Linked List"],
  ["trie", "Trie"], ["recursion", "Recursion"], ["divide-and-conquer", "Divide and Conquer"]
];

const I = (d: string, extra = '') =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;

const CATEGORIES: [slug: string, name: string, icon: string][] = [
  ["", "All Topics", I('<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>')],
  ["algorithms", "Algorithms", I('<path d="M4 4h6v6H4zM14 14h6v6h-6zM14 7h3a3 3 0 0 1 3 3M10 17H7a3 3 0 0 1-3-3"/>', 'style="color:#ffa116"')],
  ["database", "Database", I('<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>', 'style="color:#3b82f6"')],
  ["shell", "Shell", I('<path d="M4 17l6-6-6-6M12 19h8"/>', 'style="color:#2cbb5d"')],
  ["concurrency", "Concurrency", I('<path d="M5 7h10a4 4 0 0 1 0 8H9M19 17H9a4 4 0 0 1 0-8"/>', 'style="color:#a855f7"')],
  ["javascript", "JavaScript", I('<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M10 9v6a2 2 0 0 1-3 1M17 10a2 2 0 0 0-3 0c0 2 3 1 3 3a2 2 0 0 1-3 1"/>', 'style="color:#38bdf8"')],
  ["pandas", "pandas", I('<path d="M6 3v18M12 3v6M12 13v8M18 3v18"/><rect x="10" y="8" width="4" height="6" rx="1"/>', 'style="color:#e879f9"')]
];

const SORTS: { label: string; orderBy?: SortField; sortOrder?: "ASCENDING" | "DESCENDING" }[] = [
  { label: "Custom (by number)" },
  { label: "Acceptance: high to low", orderBy: "AC_RATE", sortOrder: "DESCENDING" },
  { label: "Acceptance: low to high", orderBy: "AC_RATE", sortOrder: "ASCENDING" },
  { label: "Difficulty: easy to hard", orderBy: "DIFFICULTY", sortOrder: "ASCENDING" },
  { label: "Difficulty: hard to easy", orderBy: "DIFFICULTY", sortOrder: "DESCENDING" }
];

/** Each sort's value in the URL, in the same order as SORTS. */
const SORT_KEYS = ["", "acceptance-desc", "acceptance-asc", "difficulty-asc", "difficulty-desc"];

const ICON = {
  check: I('<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>'),
  half: I('<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>'),
  calendar: I('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  lock: I('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  ring: I('<circle cx="12" cy="12" r="9"/>')
};

export interface CatalogOptions {
  onOpenProblem: (slug: string, index: number, summary?: ProblemSummary) => void;
  onOpenDemo: () => void;
  onOpenAnalytics: () => void;
  /** Whether the LeetCode problem library is available (leetcode_catalog flag). */
  libraryEnabled: () => boolean;
  /** Whether to show the sidebar's Demo challenge button (show_demo_button flag). */
  demoButtonEnabled: () => boolean;
}

export class CatalogPage {
  private filters: ProblemFilters = {};
  private sortIndex = 0;
  private problems: ProblemSummary[] = [];
  private total = Infinity;
  private loading = false;
  private token = 0;
  private started = false;
  private libraryLoaded = false;
  private daily: DailyChallenge | null = null;
  private totals: Record<string, number> = {};
  private searchTimer = 0;

  private rowsEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private solvedEl!: HTMLElement;
  private filterChipsEl!: HTMLElement;

  constructor(private root: HTMLElement, private options: CatalogOptions) {}

  /** Render (first time) and refresh. Safe to call on every visit. */
  show(): void {
    if (!this.started) {
      this.started = true;
      this.render();
      onProgressChange(() => this.refreshProgress());
    }
    this.applyUrl();
    this.applyFlags();
    this.refreshProgress();
  }

  /**
   * Apply the flags: show or hide the Demo challenge button, and everything
   * that depends on LeetCode, loading it the first time it's enabled. Call
   * again when flags change.
   */
  applyFlags(): void {
    if (!this.started) return;
    this.root.querySelector<HTMLElement>('[data-demo-button]')!.hidden = !this.options.demoButtonEnabled();
    const enabled = this.options.libraryEnabled();
    this.root.classList.toggle('library-off', !enabled);
    if (enabled && !this.libraryLoaded) {
      this.libraryLoaded = true;
      this.reload();
      this.loadSidebarData();
    }
  }

  // --------------------------------------------------------------------------
  // Filters in the URL, so they can be shared and Back restores them
  // --------------------------------------------------------------------------

  private filterParams(): string {
    const f = this.filters;
    const params = new URLSearchParams();
    if (f.search?.trim()) params.set('q', f.search.trim());
    if (f.tag) params.set('topic', f.tag);
    if (f.category) params.set('category', f.category);
    if (f.difficulty) params.set('difficulty', f.difficulty);
    if (this.sortIndex) params.set('sort', SORT_KEYS[this.sortIndex]);
    return params.toString();
  }

  /** Take the filters from the URL, ignoring values that don't exist. */
  private applyUrl(): void {
    const params = new URLSearchParams(location.search);
    const known = <T extends string>(name: string, values: readonly T[]) =>
      values.find(value => value !== '' && value === params.get(name));
    const before = this.filterParams();
    clearTimeout(this.searchTimer);
    this.sortIndex = Math.max(0, SORT_KEYS.indexOf(params.get('sort') ?? ''));
    this.filters = {
      search: params.get('q') ?? '',
      tag: known('topic', TOPICS.map(t => t[0])),
      category: known('category', CATEGORIES.map(c => c[0])),
      difficulty: known('difficulty', ['Easy', 'Medium', 'Hard'] as const),
      orderBy: SORTS[this.sortIndex].orderBy,
      sortOrder: SORTS[this.sortIndex].sortOrder
    };
    this.syncControls();
    if (this.libraryLoaded && this.filterParams() !== before) this.reload();
  }

  private writeUrl(): void {
    // A late search must not touch another page's URL
    const page = document.body.classList;
    if (!page.contains('view-catalog') || page.contains('view-dashboard')) return;
    const query = this.filterParams();
    history.replaceState(null, '', query ? `?${query}` : location.pathname);
  }

  private clearFilters(): void {
    clearTimeout(this.searchTimer);
    this.filters = {};
    this.sortIndex = 0;
    this.syncControls();
    this.reload();
  }

  /** Make the search box, topics, categories and sort button match the filters. */
  private syncControls(): void {
    this.root.querySelector<HTMLInputElement>('[data-search]')!.value = this.filters.search ?? '';
    this.root.querySelectorAll<HTMLElement>('[data-category]').forEach(pill => {
      const active = pill.dataset.category === (this.filters.category ?? '');
      pill.classList.toggle('active', active);
      pill.setAttribute('aria-pressed', String(active));
    });
    this.root.querySelector('[data-sort]')!.classList.toggle('has-value', this.sortIndex !== 0);
    this.renderTopics(this.totals);
  }

  // --------------------------------------------------------------------------
  // Static structure
  // --------------------------------------------------------------------------

  private render(): void {
    this.root.innerHTML = `
      <nav class="cat-nav" aria-label="Main">
        <a class="brand" href="./">
          <span class="brand-mark">${I('<path d="M5 12l5 5L20 7"/>', 'stroke-width="2.5"')}</span>
          <span class="brand-name">ProveCode</span>
        </a>
        <div class="cat-nav-links">
          <a class="cat-nav-link active" href="./" aria-current="page">Problems</a>
          <a class="cat-nav-link" href="?view=analytics" data-analytics>Analytics</a>
        </div>
        <div class="cat-nav-right">
          <button class="cat-nav-search" data-focus-search>${I('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>')}<span>Search</span></button>
          <div class="avatar" title="Progress is saved in this browser">U</div>
        </div>
      </nav>
      <div class="cat-layout">
        <aside class="cat-side" aria-label="Sections">
          <a class="cat-side-item active" href="./">${I('<path d="M4 19V5M8 19V5M12 19l4-14 4 14"/>')}Library</a>
          <button class="cat-side-item" data-demo data-demo-button>${I('<path d="M5 12l5 5L20 7"/>')}Demo challenge</button>
          <button class="cat-side-item" data-random data-library>${I('<path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>')}Random problem</button>
          <div class="cat-side-sep"></div>
          <p class="cat-side-note">Your progress is saved in this browser. Prove a problem by passing its Bug Hunt.</p>
        </aside>

        <main class="cat-main">
          <div class="cat-cards">
            <button class="cat-card demo" data-demo>
              <span class="cat-card-kicker">Start here</span>
              <span class="cat-card-title">Try the <span data-bug-hunt-seconds>90</span>-second Bug Hunt</span>
              <span class="cat-card-sub">Demo challenge · Find Maximum in Array</span>
            </button>
            <button class="cat-card daily" data-daily data-library>
              <span class="cat-card-kicker">Daily problem</span>
              <span class="cat-card-title" data-daily-title>Loading today's problem…</span>
              <span class="cat-card-sub" data-daily-sub>&nbsp;</span>
            </button>
            <button class="cat-card how" data-random data-library>
              <span class="cat-card-kicker">Feeling lucky</span>
              <span class="cat-card-title">Pick a random problem</span>
              <span class="cat-card-sub">Uses your current filters</span>
            </button>
          </div>

          <div class="cat-offline" data-offline>
            <strong>The problem library is unavailable right now.</strong>
            You can still practise with the demo challenge above; your progress is kept.
          </div>

          <div class="cat-topics-row" data-library>
            <div class="cat-topics collapsed" data-topics></div>
            <button class="cat-expand" data-expand aria-expanded="false">Expand ${I('<path d="M6 9l6 6 6-6"/>')}</button>
          </div>

          <div class="cat-pills" role="group" aria-label="Category" data-library>
            ${CATEGORIES.map(([slug, name, icon]) =>
              `<button class="cat-pill${slug === '' ? ' active' : ''}" data-category="${slug}">${icon}${name}</button>`).join('')}
          </div>

          <div class="cat-toolbar" data-library>
            <label class="cat-search">${I('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>')}
              <input type="search" placeholder="Search questions" aria-label="Search questions" data-search />
            </label>
            <button class="cat-round" data-sort title="Sort" aria-label="Sort" aria-haspopup="menu">${I('<path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/>')}</button>
            <button class="cat-round" data-filter title="Filter by difficulty" aria-label="Filter by difficulty" aria-haspopup="menu">${I('<path d="M3 5h18l-7 8v6l-4-2v-4z"/>')}</button>
            <span class="cat-solved" data-solved>${ICON.ring}<span>0/— Proven</span></span>
            <button class="cat-round" data-random title="Random problem" aria-label="Random problem">${I('<path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>')}</button>
          </div>
          <div class="cat-active-filters" data-filter-chips data-library></div>

          <div class="cat-rows" role="list" data-rows data-library></div>
          <div class="cat-status" role="status" data-status data-library></div>
        </main>

        <aside class="cat-right">
          <section class="cat-box cal" aria-label="Daily challenge calendar" data-calendar data-library></section>
          <section class="cat-box" aria-label="Your progress" data-progress></section>
        </aside>
      </div>`;

    mountAccount(this.root.querySelector<HTMLElement>('.avatar'));
    this.rowsEl = this.root.querySelector('[data-rows]')!;
    this.statusEl = this.root.querySelector('[data-status]')!;
    this.solvedEl = this.root.querySelector('[data-solved] span')!;
    this.filterChipsEl = this.root.querySelector('[data-filter-chips]')!;

    this.root.querySelectorAll<HTMLElement>('[data-demo]').forEach(b => b.addEventListener('click', () => this.options.onOpenDemo()));
    this.root.querySelectorAll<HTMLElement>('[data-random]').forEach(b => b.addEventListener('click', () => this.openRandom()));
    this.root.querySelector('[data-daily]')!.addEventListener('click', () => {
      if (this.daily) this.options.onOpenProblem(this.daily.problem.slug, -1);
    });

    this.root.querySelector<HTMLElement>('[data-analytics]')!.addEventListener('click', e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return; // let it open in a new tab
      e.preventDefault();
      this.options.onOpenAnalytics();
    });

    const search = this.root.querySelector<HTMLInputElement>('[data-search]')!;
    this.root.querySelector('[data-focus-search]')!.addEventListener('click', () => {
      search.scrollIntoView({ block: 'center', behavior: 'smooth' });
      search.focus({ preventScroll: true });
    });
    search.addEventListener('input', () => {
      clearTimeout(this.searchTimer);
      this.searchTimer = window.setTimeout(() => { this.filters.search = search.value; this.reload(); }, 300);
    });

    this.root.querySelectorAll<HTMLElement>('[data-category]').forEach(pill => pill.addEventListener('click', () => {
      this.filters.category = pill.dataset.category || undefined;
      this.syncControls();
      this.reload();
    }));

    const sortBtn = this.root.querySelector<HTMLElement>('[data-sort]')!;
    sortBtn.addEventListener('click', () => showMenu(sortBtn,
      SORTS.map((s, i) => ({ label: s.label, value: i, checked: i === this.sortIndex })),
      i => {
        this.sortIndex = i;
        this.filters.orderBy = SORTS[i].orderBy;
        this.filters.sortOrder = SORTS[i].sortOrder;
        sortBtn.classList.toggle('has-value', i !== 0);
        this.reload();
      }, { label: 'Sort problems' }));

    const filterBtn = this.root.querySelector<HTMLElement>('[data-filter]')!;
    filterBtn.addEventListener('click', () => showMenu(filterBtn,
      (['', 'Easy', 'Medium', 'Hard'] as const).map(d => ({ label: d || 'All difficulties', value: d, checked: (this.filters.difficulty ?? '') === d })),
      d => { this.filters.difficulty = d; this.reload(); }, { label: 'Filter by difficulty' }));

    this.renderTopics({});
    const expand = this.root.querySelector<HTMLElement>('[data-expand]')!;
    expand.addEventListener('click', () => {
      const box = this.root.querySelector<HTMLElement>('[data-topics]')!;
      const open = box.classList.toggle('collapsed') === false;
      expand.setAttribute('aria-expanded', String(open));
      expand.firstChild!.textContent = open ? 'Collapse ' : 'Expand ';
      expand.querySelector('svg')!.style.transform = open ? 'rotate(180deg)' : '';
    });
    new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) this.loadMore();
    }, { rootMargin: '400px' }).observe(this.statusEl);
  }

  private renderTopics(counts: Record<string, number>): void {
    const box = this.root.querySelector<HTMLElement>('[data-topics]')!;
    box.replaceChildren(...TOPICS.map(([slug, name]) => {
      const btn = document.createElement('button');
      btn.className = `cat-topic${this.filters.tag === slug ? ' active' : ''}`;
      btn.setAttribute('aria-pressed', String(this.filters.tag === slug));
      const label = document.createElement('span');
      label.className = 'cat-topic-name';
      label.textContent = name;
      const count = document.createElement('span');
      count.className = 'cat-topic-count';
      count.textContent = counts[slug] != null ? String(counts[slug]) : '…';
      btn.append(label, count);
      btn.addEventListener('click', () => {
        this.filters.tag = this.filters.tag === slug ? undefined : slug;
        this.renderTopics(counts);
        this.reload();
      });
      return btn;
    }));
  }

  // --------------------------------------------------------------------------
  // Problem table
  // --------------------------------------------------------------------------

  private isDefaultView(): boolean {
    const f = this.filters;
    return !f.search?.trim() && !f.difficulty && !f.category && !f.tag && !f.orderBy;
  }

  private reload(): void {
    this.token++;
    this.problems = [];
    this.total = Infinity;
    this.loading = false;
    this.rowsEl.replaceChildren();
    this.statusEl.textContent = '';
    this.writeUrl();
    this.renderFilterChips();
    this.root.querySelector('[data-filter]')!.classList.toggle('has-value', !!this.filters.difficulty);
    if (this.isDefaultView() && this.daily) this.rowsEl.appendChild(this.dailyRow(this.daily));
    this.loadMore();
  }

  private renderFilterChips(): void {
    const chips: [string, () => void][] = [];
    const f = this.filters;
    if (f.tag) chips.push([TOPICS.find(t => t[0] === f.tag)?.[1] ?? f.tag, () => { f.tag = undefined; this.renderTopics(this.totals); }]);
    if (f.difficulty) chips.push([f.difficulty, () => { f.difficulty = ''; }]);
    if (f.orderBy) chips.push([SORTS[this.sortIndex].label, () => {
      this.sortIndex = 0; f.orderBy = undefined; f.sortOrder = undefined;
      this.root.querySelector('[data-sort]')!.classList.remove('has-value');
    }]);
    this.filterChipsEl.replaceChildren(...chips.map(([label, clear]) => {
      const chip = document.createElement('span');
      chip.className = 'cat-filter-chip';
      chip.textContent = label;
      const x = document.createElement('button');
      x.setAttribute('aria-label', `Remove filter ${label}`);
      x.textContent = '×';
      x.addEventListener('click', () => { clear(); this.reload(); });
      chip.appendChild(x);
      return chip;
    }));
    if (!this.isDefaultView()) {
      const clearAll = document.createElement('button');
      clearAll.className = 'link-btn';
      clearAll.textContent = 'Clear all';
      clearAll.addEventListener('click', () => this.clearFilters());
      this.filterChipsEl.appendChild(clearAll);
    }
    this.filterChipsEl.hidden = this.isDefaultView();
  }

  private async loadMore(): Promise<void> {
    if (this.loading || this.problems.length >= this.total || !this.options.libraryEnabled()) return;
    if (!document.body.classList.contains('view-catalog')) return;
    this.loading = true;
    const token = this.token;
    this.statusEl.textContent = 'Loading…';
    try {
      const page = await fetchProblemList({ ...this.filters, skip: this.problems.length, limit: PAGE_SIZE });
      if (token !== this.token) return;
      const start = this.problems.length;
      this.total = page.total;
      this.problems.push(...page.problems);
      const frag = document.createDocumentFragment();
      page.problems.forEach((p, i) => frag.appendChild(this.row(p, start + i)));
      this.rowsEl.appendChild(frag);
      this.statusEl.textContent = this.problems.length === 0 ? 'No questions match these filters.' : '';
    } catch (err) {
      if (token !== this.token) return;
      this.statusEl.replaceChildren(document.createTextNode(`Couldn't load problems: ${(err as Error).message}. `));
      const retry = document.createElement('button');
      retry.className = 'link-btn';
      retry.textContent = 'Retry';
      retry.addEventListener('click', () => this.loadMore());
      this.statusEl.appendChild(retry);
    } finally {
      if (token === this.token) this.loading = false;
    }
  }

  private statusIcon(slug: string): HTMLElement {
    const cell = document.createElement('span');
    cell.className = 'cat-row-status';
    const status = progressStatus(slug);
    if (status === 'proven') { cell.innerHTML = ICON.check; cell.classList.add('status-proven'); cell.title = 'Proven'; }
    else if (status === 'attempted') { cell.innerHTML = ICON.half; cell.classList.add('status-attempted'); cell.title = 'Attempted'; }
    return cell;
  }

  private row(p: ProblemSummary, index: number): HTMLElement {
    const row = document.createElement('button');
    row.className = 'cat-row';
    row.setAttribute('role', 'listitem');
    row.dataset.slug = p.slug;
    const title = document.createElement('span');
    title.className = 'cat-row-title';
    title.textContent = `${p.frontendId}. ${p.title}`;
    const ac = document.createElement('span');
    ac.className = 'cat-row-ac';
    ac.textContent = `${p.acRate.toFixed(1)}%`;
    const diff = document.createElement('span');
    diff.className = `cat-row-diff diff-text-${p.difficulty}`;
    diff.textContent = p.difficulty === 'Medium' ? 'Med.' : p.difficulty;
    const lock = document.createElement('span');
    lock.className = 'cat-row-lock';
    if (p.paidOnly) { lock.innerHTML = ICON.lock; lock.title = 'Premium'; }
    row.append(this.statusIcon(p.slug), title, ac, diff, lock);
    row.addEventListener('click', () => this.options.onOpenProblem(p.slug, this.isDefaultView() ? index : -1, p));
    return row;
  }

  private dailyRow(d: DailyChallenge): HTMLElement {
    const row = this.row({ ...d.problem, paidOnly: false, acRate: NaN, tags: [] }, -1);
    row.classList.add('cat-row-daily');
    const status = row.querySelector('.cat-row-status')!;
    if (!status.innerHTML) { status.innerHTML = ICON.calendar; status.classList.add('status-daily'); (status as HTMLElement).title = 'Daily problem'; }
    row.querySelector('.cat-row-ac')!.textContent = 'Today';
    return row;
  }

  private async openRandom(): Promise<void> {
    if (!this.options.libraryEnabled()) return;
    try {
      const { orderBy, sortOrder, ...rest } = this.filters;
      this.options.onOpenProblem(await fetchRandomSlug(rest), -1);
    } catch (err) {
      this.statusEl.textContent = `Couldn't pick a random problem: ${(err as Error).message}`;
    }
  }

  // --------------------------------------------------------------------------
  // Sidebar: daily calendar + progress ring
  // --------------------------------------------------------------------------

  private async loadSidebarData(): Promise<void> {
    this.renderCalendar();
    this.refreshProgress();

    fetchDaily().then(d => {
      this.daily = d;
      this.root.querySelector('[data-daily-title]')!.textContent = `${d.problem.frontendId}. ${d.problem.title}`;
      this.root.querySelector('[data-daily-sub]')!.textContent = `${d.problem.difficulty} · ${new Date(d.date + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })}`;
      this.renderCalendar();
      if (this.isDefaultView() && !this.rowsEl.querySelector('.cat-row-daily')) this.rowsEl.prepend(this.dailyRow(d));
    }).catch(() => {
      this.root.querySelector('[data-daily-title]')!.textContent = 'Daily problem unavailable';
    });

    const sets: Record<string, ProblemFilters> = { all: {}, Easy: { difficulty: 'Easy' }, Medium: { difficulty: 'Medium' }, Hard: { difficulty: 'Hard' } };
    for (const [slug] of TOPICS) sets[slug] = { tag: slug };
    fetchCounts(sets).then(counts => {
      this.totals = counts;
      this.renderTopics(counts);
      this.refreshProgress();
    }).catch(() => { /* counts are decorative; leave placeholders */ });
  }

  private renderCalendar(): void {
    const box = this.root.querySelector<HTMLElement>('[data-calendar]')!;
    const today = this.daily ? new Date(this.daily.date + 'T00:00:00Z') : new Date();
    const y = today.getUTCFullYear(), m = today.getUTCMonth(), d = today.getUTCDate();
    const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
    const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const month = today.toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' });

    const title = document.createElement('div');
    title.className = 'cat-box-title';
    title.innerHTML = `<span>Day ${d}</span>`;
    const small = document.createElement('small');
    small.textContent = `${month} ${y} · UTC`;
    title.appendChild(small);

    const grid = document.createElement('div');
    grid.className = 'cal-grid';
    for (const dow of ['S', 'M', 'T', 'W', 'T', 'F', 'S']) {
      const c = document.createElement('span'); c.className = 'cal-dow'; c.textContent = dow; grid.appendChild(c);
    }
    for (let i = 0; i < first; i++) grid.appendChild(document.createElement('span'));
    for (let day = 1; day <= days; day++) {
      const cell = document.createElement('span');
      cell.className = `cal-day ${day < d ? 'past' : day > d ? 'future' : 'today'}`;
      if (day === d) {
        const btn = document.createElement('button');
        btn.textContent = String(day);
        btn.title = 'Open the daily problem';
        btn.addEventListener('click', () => { if (this.daily) this.options.onOpenProblem(this.daily.problem.slug, -1); });
        cell.appendChild(btn);
      } else {
        cell.textContent = String(day);
      }
      grid.appendChild(cell);
    }
    box.replaceChildren(title, grid);

    if (this.daily) {
      const link = document.createElement('button');
      link.className = 'cal-daily';
      link.innerHTML = `<span class="diff-text-${this.daily.problem.difficulty}">${this.daily.problem.difficulty}</span>`;
      const strong = document.createElement('strong');
      strong.textContent = `${this.daily.problem.frontendId}. ${this.daily.problem.title}`;
      link.appendChild(strong);
      link.addEventListener('click', () => this.options.onOpenProblem(this.daily!.problem.slug, -1));
      box.appendChild(link);
    }
  }

  private refreshProgress(): void {
    if (!this.started) return;
    const stats = progressStats();
    const total = this.totals.all;
    this.solvedEl.textContent = `${stats.proven}/${total ? total.toLocaleString() : '—'} Proven`;

    const box = this.root.querySelector<HTMLElement>('[data-progress]')!;
    const diffs: Difficulty[] = ['Easy', 'Medium', 'Hard'];
    const color: Record<Difficulty, string> = { Easy: 'var(--easy)', Medium: 'var(--medium)', Hard: 'var(--hard)' };

    // Ring: 270° arc split into three tracks sized by each difficulty's share
    // of all problems, each filled by the learner's proven count.
    const R = 52, C = 2 * Math.PI * R, sweep = 0.75, gap = 0.012;
    const grand = diffs.reduce((n, k) => n + (this.totals[k] ?? 0), 0) || 1;
    let offset = 0;
    const arcs = diffs.map(k => {
      const share = ((this.totals[k] ?? 0) / grand) * sweep;
      const len = Math.max(share - gap, 0);
      const filled = this.totals[k] ? Math.min(stats.byDifficulty[k] / this.totals[k], 1) * len : 0;
      const start = offset;
      offset += share;
      const arc = (l: number, stroke: string, opacity: number) =>
        `<circle cx="60" cy="60" r="${R}" fill="none" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="5" stroke-linecap="round"
          stroke-dasharray="${l * C} ${C}" stroke-dashoffset="${-start * C}" />`;
      return arc(len, color[k], 0.22) + (filled > 0 ? arc(Math.max(filled, 0.004), color[k], 1) : '');
    }).join('');

    box.innerHTML = `
      <div class="cat-box-title"><span>Your progress</span><small>this browser</small></div>
      <div class="prog">
        <div class="prog-ring">
          <svg viewBox="0 0 120 120" aria-hidden="true"><g transform="rotate(135 60 60)">${arcs}</g></svg>
          <div class="prog-center">
            <div class="prog-count">${stats.proven}<small>/${total ? total.toLocaleString() : '—'}</small></div>
            <div class="prog-label">✓ Proven</div>
            <div class="prog-attempting">${stats.attempted} Attempting</div>
          </div>
        </div>
        <div class="prog-diffs">
          ${diffs.map(k => `<div class="prog-diff"><span class="diff-text-${k}">${k === 'Medium' ? 'Med.' : k}</span><b>${stats.byDifficulty[k]}/${this.totals[k] ?? '—'}</b></div>`).join('')}
        </div>
      </div>`;

    // Status icons on rows already rendered
    this.rowsEl.querySelectorAll<HTMLElement>('.cat-row').forEach(row => {
      const old = row.querySelector('.cat-row-status')!;
      if (row.classList.contains('cat-row-daily') && !progressStatus(row.dataset.slug!)) return;
      old.replaceWith(this.statusIcon(row.dataset.slug!));
    });
  }
}

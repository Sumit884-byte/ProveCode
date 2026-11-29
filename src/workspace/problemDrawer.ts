// ============================================================================
// Problem List drawer: search, difficulty filter, infinite scroll
// ============================================================================

import { Difficulty, ProblemSummary, fetchProblemList } from "../leetcode/api";

const PAGE_SIZE = 50;

export interface ProblemDrawerOptions {
  /** Called when a LeetCode problem is picked. `index` is its position in the current filtered list. */
  onSelect: (problem: ProblemSummary, index: number) => void;
  /** Called when the built-in demo problem is picked. */
  onSelectDemo: () => void;
  demoTitle: string;
}

export class ProblemDrawer {
  private root: HTMLElement;
  private listEl: HTMLElement;
  private countEl: HTMLElement;
  private statusEl: HTMLElement;
  private searchEl: HTMLInputElement;
  private difficultyEl: HTMLSelectElement;
  private observer: IntersectionObserver;

  private problems: ProblemSummary[] = [];
  private total = Infinity;
  private loading = false;
  private requestToken = 0;
  private activeSlug: string | null = null;

  constructor(private options: ProblemDrawerOptions) {
    this.root = document.createElement('div');
    this.root.className = 'pl-root';
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="pl-backdrop"></div>
      <aside class="pl-drawer" role="dialog" aria-label="Problem list">
        <div class="pl-head">
          <strong>Problem List</strong>
          <button class="icon-btn pl-close" aria-label="Close problem list">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="pl-controls">
          <div class="pl-search">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
            <input type="search" placeholder="Search questions" aria-label="Search questions" />
          </div>
          <select class="pl-difficulty" aria-label="Difficulty">
            <option value="">Difficulty</option>
            <option value="Easy">Easy</option>
            <option value="Medium">Medium</option>
            <option value="Hard">Hard</option>
          </select>
        </div>
        <div class="pl-count"></div>
        <div class="pl-list" role="list"></div>
        <div class="pl-status"></div>
      </aside>`;
    document.body.appendChild(this.root);

    this.listEl = this.root.querySelector('.pl-list')!;
    this.countEl = this.root.querySelector('.pl-count')!;
    this.statusEl = this.root.querySelector('.pl-status')!;
    this.searchEl = this.root.querySelector('.pl-search input')!;
    this.difficultyEl = this.root.querySelector('.pl-difficulty')!;

    this.root.querySelector('.pl-backdrop')!.addEventListener('click', () => this.close());
    this.root.querySelector('.pl-close')!.addEventListener('click', () => this.close());
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !this.root.hidden) this.close();
    });

    let debounce = 0;
    this.searchEl.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = window.setTimeout(() => this.reset(), 300);
    });
    this.difficultyEl.addEventListener('change', () => this.reset());

    this.observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) this.loadMore();
    }, { root: this.listEl, rootMargin: '200px' });
    this.observer.observe(this.statusEl);
  }

  open(): void {
    this.root.hidden = false;
    if (this.problems.length === 0 && !this.loading) this.reset();
    this.searchEl.focus();
  }

  close(): void {
    this.root.hidden = true;
  }

  setActive(slug: string | null): void {
    this.activeSlug = slug;
    this.listEl.querySelectorAll<HTMLElement>('.pl-row').forEach(row =>
      row.classList.toggle('active', row.dataset.slug === (slug ?? '__demo__')));
  }

  /** The problem `delta` positions away from `index` under the current filters. */
  async neighbor(index: number, delta: number): Promise<{ problem: ProblemSummary; index: number } | null> {
    const target = index + delta;
    if (target < 0) return null;
    if (this.problems[target]) return { problem: this.problems[target], index: target };
    const page = await fetchProblemList({ ...this.filters(), skip: target, limit: 1 });
    return page.problems[0] ? { problem: page.problems[0], index: target } : null;
  }

  private filters() {
    return {
      search: this.searchEl.value,
      difficulty: this.difficultyEl.value as Difficulty | ''
    };
  }

  private reset(): void {
    this.requestToken++;
    this.problems = [];
    this.total = Infinity;
    this.loading = false;
    this.listEl.replaceChildren();
    this.countEl.textContent = '';

    const f = this.filters();
    if (!f.search.trim() && !f.difficulty) {
      this.listEl.appendChild(this.row({
        frontendId: '★', title: this.options.demoTitle, slug: '__demo__',
        difficulty: 'Medium', paidOnly: false, acRate: NaN, tags: []
      }, -1));
    }
    this.loadMore();
  }

  private async loadMore(): Promise<void> {
    if (this.loading || this.problems.length >= this.total || this.root.hidden) return;
    this.loading = true;
    const token = this.requestToken;
    this.statusEl.textContent = 'Loading…';

    try {
      const page = await fetchProblemList({ ...this.filters(), skip: this.problems.length, limit: PAGE_SIZE });
      if (token !== this.requestToken) return; // filters changed meanwhile
      const start = this.problems.length;
      this.total = page.total;
      this.problems.push(...page.problems);
      this.countEl.textContent = `${page.total.toLocaleString()} questions`;
      const frag = document.createDocumentFragment();
      page.problems.forEach((p, i) => frag.appendChild(this.row(p, start + i)));
      this.listEl.appendChild(frag);
      this.statusEl.textContent = this.problems.length === 0 ? 'No matching questions.' : '';
    } catch (err) {
      if (token !== this.requestToken) return;
      this.statusEl.replaceChildren(
        document.createTextNode(`Couldn't load problems: ${(err as Error).message}. `),
        this.retryButton()
      );
    } finally {
      if (token === this.requestToken) {
        this.loading = false;
        // keep filling if the sentinel is still on screen
        if (this.problems.length < this.total && this.problems.length > 0) {
          requestAnimationFrame(() => {
            const r = this.statusEl.getBoundingClientRect();
            if (r.top < this.listEl.getBoundingClientRect().bottom + 200) this.loadMore();
          });
        }
      }
    }
  }

  private retryButton(): HTMLElement {
    const btn = document.createElement('button');
    btn.className = 'link-btn';
    btn.textContent = 'Retry';
    btn.addEventListener('click', () => { this.statusEl.textContent = ''; this.loadMore(); });
    return btn;
  }

  private row(p: ProblemSummary, index: number): HTMLElement {
    const row = document.createElement('button');
    row.className = 'pl-row';
    row.setAttribute('role', 'listitem');
    row.dataset.slug = p.slug;
    if (p.slug === (this.activeSlug ?? '__demo__')) row.classList.add('active');

    const title = document.createElement('span');
    title.className = 'pl-title';
    title.textContent = `${p.frontendId}. ${p.title}`;

    const ac = document.createElement('span');
    ac.className = 'pl-ac';
    ac.textContent = Number.isNaN(p.acRate) ? 'Demo' : `${p.acRate.toFixed(1)}%`;

    const diff = document.createElement('span');
    diff.className = `pl-diff diff-${p.difficulty}`;
    diff.textContent = p.difficulty === 'Medium' ? 'Med.' : p.difficulty;

    const lock = document.createElement('span');
    lock.className = 'pl-lock';
    if (p.paidOnly) {
      lock.title = 'Premium';
      lock.innerHTML = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
    }

    row.append(title, ac, diff, lock);
    row.addEventListener('click', () => {
      if (index < 0) this.options.onSelectDemo();
      else this.options.onSelect(p, index);
      this.close();
    });
    return row;
  }
}

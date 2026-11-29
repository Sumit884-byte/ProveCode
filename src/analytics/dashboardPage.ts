// ============================================================================
// Mastery analytics (?view=analytics): how many attempts are proven, which
// are worth a review, and how that changes over time. ?sample=1 shows
// made-up data instead, always labeled as such.
// ============================================================================

import "./dashboard.css";
import { aiConfigured, aiSetting } from "../ai/hybrid";
import { mountAccount } from "../auth/clerk";
import type { BugRuleType } from "../contracts";
import { Attempt, clearAnalytics, loadAttempts } from "../learner/attempts";
import { el } from "../ui/dom";
import { sampleAttempts } from "./sampleData";
import {
  Bucket, Group, PASTE_LIMIT, Period, Summary, TAB_LIMIT,
  groupOf, isMostlyPasted, leftTabOften, pasteShare, percent, summarize
} from "./summary";

const GROUPS: { id: Group; label: string }[] = [
  { id: "independent", label: "Proven, no signals" },
  { id: "review", label: "Worth a review" },
  { id: "practicing", label: "Still practicing" }
];

const RULES: Record<BugRuleType, string> = {
  OFF_BY_ONE: "Off by one",
  OPERATOR_FLIP: "Flipped operator",
  RETURN_TAMPER: "Changed return value",
  LOOP_INIT_SHIFT: "Shifted starting value",
  BOUNDARY_NEGATION: "Reversed condition"
};

const RESULTS: Record<Attempt["result"], string> = { proven: "✓ Proven", not_yet: "✗ Not Yet", unfinished: "– Not finished" };

const LOG_SIZE = 20;
const SIGNAL_RULES = `${PASTE_LIMIT * 100}% or more pasted, or left the tab ${TAB_LIMIT} or more times`;

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const showPercent = (value: number | null) => (value === null ? "—" : `${value}%`);

export interface DashboardOptions {
  onHome: () => void;
  onDemo: () => void;
}

export class DashboardPage {
  private period: Period = "monthly";
  private tooltip = el("div", "dash-tooltip");

  constructor(private root: HTMLElement, private options: DashboardOptions) {
    this.tooltip.hidden = true;
    this.tooltip.setAttribute("aria-hidden", "true"); // each bar's label says the same
  }

  show(): void {
    const params = new URLSearchParams(location.search);
    this.period = params.get("period") === "yearly" ? "yearly" : "monthly";
    this.render(params.get("sample") === "1");
  }

  /** Change the view, keeping it in the URL so it can be linked to. */
  private change(period: Period, sample: boolean): void {
    const params = new URLSearchParams({ view: "analytics" });
    if (period === "yearly") params.set("period", period);
    if (sample) params.set("sample", "1");
    history.replaceState(null, "", `?${params}`);
    this.period = period;
    this.render(sample);
    this.root.querySelector<HTMLElement>(`[data-period="${period}"]`)?.focus({ preventScroll: true });
  }

  private render(sample: boolean): void {
    const all = sample ? sampleAttempts() : loadAttempts();
    const summary = summarize(all, this.period);
    this.tooltip.hidden = true;

    const main = el("main", "dash-main");
    main.append(this.header(sample), this.chips(summary, sample));
    if (sample) {
      const banner = el("div", "dash-banner");
      banner.append(el("strong", undefined, "Sample data. "),
        "These numbers are made up to show a full dashboard. They aren't from real learners and don't measure how well ProveCode works.");
      main.append(banner);
    }
    if (!summary.attempts.length) {
      main.append(this.empty(all.length > 0));
    } else {
      const charts = el("div", "dash-charts");
      charts.append(this.trend(summary), this.breakdown(summary));
      main.append(this.cards(summary), charts, this.log(summary));
    }
    main.append(this.about(sample, all.length > 0));
    this.root.replaceChildren(this.nav(), main, this.tooltip);
    mountAccount(this.root.querySelector<HTMLElement>('.avatar'));
  }

  // --------------------------------------------------------------------------
  // Header
  // --------------------------------------------------------------------------

  /** The same top bar as the problem list (styles in catalog.css). */
  private nav(): HTMLElement {
    const nav = el("nav", "cat-nav");
    nav.setAttribute("aria-label", "Main");
    const brand = link("brand", "./", "", this.options.onHome);
    brand.setAttribute("aria-label", "ProveCode home");
    brand.innerHTML = `
      <span class="brand-mark"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg></span>
      <span class="brand-name">ProveCode</span>`;
    const links = el("div", "cat-nav-links");
    const current = link("cat-nav-link active", "?view=analytics", "Analytics", () => window.scrollTo(0, 0));
    current.setAttribute("aria-current", "page");
    links.append(link("cat-nav-link", "./", "Problems", this.options.onHome), current);
    const right = el("div", "cat-nav-right");
    const avatar = el("div", "avatar", "U");
    avatar.title = "Progress is saved in this browser";
    right.append(avatar);
    nav.append(brand, links, right);
    return nav;
  }

  private chips(summary: Summary, sample: boolean): HTMLElement {
    const typed = summary.attempts.reduce((n, a) => n + a.typedChars, 0);
    const pasted = summary.attempts.reduce((n, a) => n + a.pastedChars, 0);
    const switches = summary.attempts.reduce((n, a) => n + a.tabSwitches, 0);
    const chips = el("div", "dash-chips");
    if (sample) chips.append(el("span", "dash-chip sample", "Sample data"));
    chips.append(
      el("span", "dash-chip", `Pasted: ${showPercent(percent(pasted, typed + pasted))}`),
      el("span", "dash-chip", `Tab switches: ${switches.toLocaleString()}`),
      el("span", "dash-chip", `AI setting: ${!aiConfigured() || aiSetting() === "off" ? "off"
        : aiSetting() === "device" ? "on this device only" : aiSetting() === "cloud" ? "cloud only" : "Firebase hybrid"}`));
    return chips;
  }

  private header(sample: boolean): HTMLElement {
    const header = el("div", "dash-header");
    const text = el("div");
    text.append(el("h1", undefined, "Mastery & Practice Signals"),
      el("p", undefined, "Challenge results, pasting and tab switches for your accepted code. Signals suggest what to review. They can't show who or what wrote the code."));
    const periods = el("div", "dash-periods");
    periods.setAttribute("role", "group");
    periods.setAttribute("aria-label", "Time range");
    for (const [period, label] of [["monthly", `Monthly (${new Date().getFullYear()})`], ["yearly", "Yearly"]] as const) {
      const button = el("button", undefined, label);
      button.dataset.period = period;
      button.setAttribute("aria-pressed", String(period === this.period));
      button.addEventListener("click", () => this.change(period, sample));
      periods.append(button);
    }
    header.append(text, periods);
    return header;
  }

  private empty(hasOlder: boolean): HTMLElement {
    const box = el("section", "dash-box dash-empty");
    const demo = el("button", "dash-primary", "Try the demo challenge");
    demo.addEventListener("click", this.options.onDemo);
    const sample = el("button", "link-btn", "See it with sample data");
    sample.addEventListener("click", () => this.change(this.period, true));
    const actions = el("div", "dash-actions");
    actions.append(demo, sample);
    box.append(el("h2", undefined, hasOlder ? "No attempts this year" : "No attempts yet"),
      el("p", undefined, hasOlder
        ? "Choose Yearly to see your earlier attempts."
        : "Submit a solution that passes the tests, and it will appear here. Submissions from before analytics was added aren't included."),
      actions);
    return box;
  }

  // --------------------------------------------------------------------------
  // Cards
  // --------------------------------------------------------------------------

  private cards({ attempts, counts, reviewedFinished, reviewedNotYet, growth }: Summary): HTMLElement {
    const total = attempts.length;
    const points = growth?.points ?? 0;
    const row = el("section", "dash-cards");
    row.setAttribute("aria-label", "Key numbers");
    row.append(
      card("independent", "Proven, no signals", showPercent(percent(counts.independent, total)),
        `${counts.independent} of ${plural(total, "attempt")}`),
      card("review", "Worth a review", showPercent(percent(counts.review, total)),
        `${counts.review} of ${plural(total, "attempt")} with signals`),
      card("caught", "Not Yet after signals", showPercent(percent(reviewedNotYet, reviewedFinished)),
        reviewedFinished ? `${reviewedNotYet} of ${plural(reviewedFinished, "finished challenge")} with signals` : "No finished challenges with signals"),
      card("growth", "Change in proven, no signals", growth ? `${points > 0 ? "+" : points < 0 ? "−" : ""}${Math.abs(points)} pts` : "—",
        growth ? `${growth.from} to ${growth.to}` : `Needs attempts in two ${this.period === "monthly" ? "months" : "years"}`)
    );
    return row;
  }

  // --------------------------------------------------------------------------
  // Charts
  // --------------------------------------------------------------------------

  private trend({ buckets }: Summary): HTMLElement {
    const box = panel(this.period === "monthly" ? `Attempts by month (${new Date().getFullYear()})` : "Attempts by year");
    const legend = el("div", "dash-legend");
    for (const group of GROUPS) legend.append(key(group.id, group.label));

    const { max, ticks } = scale(Math.max(...buckets.flatMap(b => GROUPS.map(g => b.counts[g.id]))));
    const plot = el("div", "dash-plot");
    for (const tick of ticks) {
      const line = el("div", "dash-tick");
      line.style.bottom = `${(tick / max) * 100}%`;
      line.append(el("span", undefined, tick.toLocaleString()));
      plot.append(line);
    }
    const columns = el("div", "dash-columns");
    for (const bucket of buckets) columns.append(this.column(bucket, max));
    plot.append(columns);
    const chart = el("div", "dash-chart");
    chart.append(plot);
    const scroller = el("div", "dash-scroll");
    scroller.append(chart);

    const details = el("details", "dash-table");
    details.append(el("summary", undefined, "View as a table"), table(
      [this.period === "monthly" ? "Month" : "Year", ...GROUPS.map(g => g.label), "Total"],
      buckets.map(b => [b.name, ...GROUPS.map(g => b.counts[g.id].toLocaleString()), b.total.toLocaleString()])));
    box.append(legend, scroller, details);
    return box;
  }

  private column(bucket: Bucket, max: number): HTMLElement {
    const column = el("div", "dash-column");
    column.tabIndex = 0;
    column.setAttribute("role", "img");
    column.setAttribute("aria-label", `${bucket.name}: ${GROUPS.map(g => `${g.label} ${bucket.counts[g.id]}`).join(", ")}`);
    const bars = el("div", "dash-bars");
    for (const group of GROUPS) {
      const bar = el("div", `dash-bar fill-${group.id}`);
      bar.style.height = `${(bucket.counts[group.id] / max) * 100}%`;
      bars.append(bar);
    }
    column.append(bars, el("span", "dash-x", bucket.label));

    const show = () => {
      this.tooltip.replaceChildren(el("div", "dash-tooltip-title", bucket.name), ...GROUPS.map(group => {
        const row = el("div", "dash-tooltip-row");
        row.append(el("i", `dash-line fill-${group.id}`), el("strong", undefined, String(bucket.counts[group.id])), el("span", undefined, group.label));
        return row;
      }));
      this.tooltip.hidden = false;
      const at = column.getBoundingClientRect(), size = this.tooltip.getBoundingClientRect();
      const left = at.left + at.width / 2 - size.width / 2;
      this.tooltip.style.left = `${Math.max(8, Math.min(left, window.innerWidth - size.width - 8))}px`;
      this.tooltip.style.top = `${Math.max(8, at.top - size.height - 4)}px`;
    };
    const hide = () => { this.tooltip.hidden = true; };
    column.addEventListener("pointerenter", show);
    column.addEventListener("pointerleave", hide);
    column.addEventListener("focus", show);
    column.addEventListener("blur", hide);
    return column;
  }

  private breakdown({ attempts, counts, mostlyPasted, leftTab, notYet }: Summary): HTMLElement {
    const total = attempts.length;
    const box = panel("Attempt breakdown");
    const body = el("div", "dash-breakdown");

    const ring = el("div", "dash-ring");
    ring.innerHTML = ringSvg(GROUPS.map(g => ({ id: g.id, share: counts[g.id] / total })));
    ring.setAttribute("role", "img");
    ring.setAttribute("aria-label", GROUPS.map(g => `${g.label}: ${counts[g.id]} of ${total}`).join(", "));
    const center = el("div", "dash-ring-center");
    center.append(el("strong", undefined, showPercent(percent(counts.review, total))), el("span", undefined, "worth a review"));
    ring.append(center);
    const groups = el("div", "dash-ring-key");
    for (const group of GROUPS) {
      const item = key(group.id, group.label);
      item.append(el("b", undefined, counts[group.id].toLocaleString()));
      groups.append(item);
    }
    const left = el("div", "dash-ring-side");
    left.append(ring, groups);

    const signals = el("div", "dash-signals");
    signals.append(
      meter("pasted", `${PASTE_LIMIT * 100}% or more pasted`, mostlyPasted, total),
      meter("tabs", `Left the tab ${TAB_LIMIT} or more times`, leftTab, total),
      meter("notyet", "Challenge result: Not Yet", notYet, total),
      el("p", "dash-note", "An attempt can count in more than one bar. Not Yet is a result, not a signal."));
    body.append(left, signals);
    box.append(body);
    return box;
  }

  // --------------------------------------------------------------------------
  // Log and notes
  // --------------------------------------------------------------------------

  private log({ attempts }: Summary): HTMLElement {
    const box = panel("Attempt log");
    const shown = attempts.slice(0, LOG_SIZE);
    const scroller = el("div", "dash-scroll");
    scroller.tabIndex = 0; // so it can be scrolled with the keyboard
    scroller.setAttribute("role", "region");
    scroller.setAttribute("aria-label", "Attempt log");
    scroller.append(table(["Problem", "Date", "Signals", "Injected bug", "Result", "Details"], shown.map(a => [
      a.title,
      new Date(a.at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }),
      groupOf(a) === "review" ? el("span", "dash-pill review", "Worth a review") : el("span", "dash-pill", "No signals"),
      a.challenge === "Boss Round" ? "Boss Round (no bug)" : a.rule ? RULES[a.rule] ?? a.rule : "—",
      el("span", `dash-pill ${a.result}`, RESULTS[a.result] ?? RESULTS.unfinished),
      details(a)
    ])));
    box.append(scroller);
    if (attempts.length > shown.length) box.append(el("p", "dash-note", `Showing the latest ${shown.length} of ${attempts.length.toLocaleString()}.`));
    return box;
  }

  private about(sample: boolean, hasData: boolean): HTMLElement {
    const box = el("section", "dash-about");
    box.append(el("p", undefined,
      `Worth a review means ${SIGNAL_RULES}. People also paste their own code or switch tabs to read docs, so this isn't proof of copying or AI use, and it doesn't affect grading. `
      + "Each accepted submission counts as one attempt. Counts cover code entered in the editor, not challenge answers. Pastes under 30 characters, code copied within the editor and links opened from ProveCode don't count. "
      + "Pasted text is never saved, and these analytics stay in this browser."));
    const actions = el("div", "dash-actions");
    const toggle = el("button", "link-btn", sample ? "Show my data" : "See sample data");
    toggle.addEventListener("click", () => this.change(this.period, !sample));
    actions.append(toggle);
    if (!sample && hasData) {
      const clear = el("button", "link-btn", "Delete my analytics data");
      clear.addEventListener("click", () => {
        if (!confirm("Delete your attempt log and the paste and tab-switch counts from this browser? Your code, submissions and progress will be kept.")) return;
        clearAnalytics();
        this.render(false);
      });
      actions.append(clear);
    }
    box.append(actions);
    return box;
  }
}

// ----------------------------------------------------------------------------
// Pieces
// ----------------------------------------------------------------------------

/** A link that stays in the app, but still opens in a new tab when asked to. */
function link(className: string, href: string, text: string, onClick: () => void): HTMLElement {
  const a = el("a", className, text) as HTMLAnchorElement;
  a.href = href;
  a.addEventListener("click", e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    onClick();
  });
  return a;
}

function panel(title: string): HTMLElement {
  const box = el("section", "dash-box");
  box.append(el("h2", undefined, title));
  return box;
}

function card(kind: string, label: string, value: string, note: string): HTMLElement {
  const box = el("div", `dash-card card-${kind}`);
  box.append(el("h2", undefined, label), el("strong", undefined, value), el("p", undefined, note));
  return box;
}

function key(group: Group, label: string): HTMLElement {
  const item = el("span", "dash-key");
  item.append(el("i", `fill-${group}`), label);
  return item;
}

function meter(kind: string, label: string, value: number, total: number): HTMLElement {
  const box = el("div", `dash-meter meter-${kind}`);
  const top = el("div", "dash-meter-top");
  top.append(el("span", undefined, label), el("b", undefined, value.toLocaleString()));
  const track = el("div", "dash-track");
  const fill = el("div");
  fill.style.width = `${(value / total) * 100}%`;
  track.append(fill);
  box.append(top, track);
  return box;
}

function table(headings: string[], rows: (string | HTMLElement)[][]): HTMLElement {
  const node = el("table");
  const head = el("tr");
  for (const heading of headings) {
    const cell = el("th", undefined, heading) as HTMLTableCellElement;
    cell.scope = "col";
    head.append(cell);
  }
  const thead = el("thead");
  thead.append(head);
  const body = el("tbody");
  for (const row of rows) {
    const line = el("tr");
    for (const value of row) {
      const cell = el("td");
      cell.append(value); // strings are added as text, never as HTML
      line.append(cell);
    }
    body.append(line);
  }
  node.append(thead, body);
  return node;
}

function details(a: Attempt): string {
  const share = pasteShare(a);
  const parts = [share === null ? "No typing or pasting recorded" : `${Math.round(share * 100)}% pasted${isMostlyPasted(a) ? " ⚑" : ""}`];
  if (a.tabSwitches) parts.push(`${plural(a.tabSwitches, "tab switch").replace("switchs", "switches")}${leftTabOften(a) ? " ⚑" : ""}`);
  return parts.join(" · ");
}

/** A round top value and whole-number ticks for an axis. */
function scale(largest: number): { max: number; ticks: number[] } {
  const rough = Math.max(1, largest) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map(n => n * power).find(n => n >= rough)!);
  const max = Math.ceil(Math.max(1, largest) / step) * step;
  return { max, ticks: Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step) };
}

function ringSvg(parts: { id: Group; share: number }[]): string {
  const radius = 50, length = 2 * Math.PI * radius;
  const visible = parts.filter(part => part.share > 0);
  const gap = visible.length > 1 ? 2 : 0;
  let start = 0;
  const arcs = visible.map(part => {
    const arc = part.share * length;
    const circle = `<circle class="stroke-${part.id}" cx="60" cy="60" r="${radius}" stroke-dasharray="${Math.max(arc - gap, 1)} ${length}" stroke-dashoffset="${-start}" />`;
    start += arc;
    return circle;
  }).join("");
  return `<svg viewBox="0 0 120 120" aria-hidden="true"><g transform="rotate(-90 60 60)" fill="none" stroke-width="14">${arcs}</g></svg>`;
}

// ============================================================================
// Feature flags & remote config (Flagsmith)
//
// FLAGS below is the single source of truth: names, safe defaults and what
// each flag does. Without VITE_FLAGSMITH_ENVIRONMENT_KEY the app uses these
// defaults and never contacts Flagsmith. With a key, values come from the
// Flagsmith environment for this learner's identity (so segments and
// percentage rollouts work), are cached, and refresh every minute.
// `npm run flags:seed` creates these flags in a Flagsmith project.
// ============================================================================

import flagsmith from '@flagsmith/flagsmith';
// Definitions live in flags.json so `npm run flags:seed` can read them too.
import FLAG_DEFINITIONS from './flags.json';

export interface FlagDefinition {
  enabled: boolean;
  value: string | number | null;
  /** Multivariate flags only: variation keys, each the same as its value. */
  variants?: string[];
  description: string;
}

export const FLAGS: Record<keyof typeof FLAG_DEFINITIONS, FlagDefinition> = FLAG_DEFINITIONS;

export type FlagName = keyof typeof FLAGS;

const ENVIRONMENT_KEY: string | undefined = import.meta.env.VITE_FLAGSMITH_ENVIRONMENT_KEY || undefined;
const API_URL: string | undefined = import.meta.env.VITE_FLAGSMITH_API_URL || undefined;
const EVENTS_URL: string | undefined = import.meta.env.VITE_FLAGSMITH_EVENTS_URL || undefined;
const INIT_TIMEOUT_MS = 1500;
const POLL_INTERVAL_MS = 60_000;

/**
 * Experiment events go to Flagsmith Cloud unless told otherwise, so a
 * self-hosted setup sends none until it has its own events URL.
 */
export function eventsAllowed(apiUrl: string | undefined, eventsUrl: string | undefined): boolean {
  if (!apiUrl || eventsUrl) return true;
  try {
    const { hostname } = new URL(apiUrl);
    return hostname === 'flagsmith.com' || hostname.endsWith('.flagsmith.com');
  } catch {
    return false;
  }
}

let connected = false;
const listeners = new Set<() => void>();

export type Traits = Record<string, string | number | boolean>;

/**
 * Start Flagsmith for this learner. Resolves once flags are loaded, or after
 * INIT_TIMEOUT_MS with cached/default values (late flags arrive via
 * onFlagsChange), so the flag service can never block the app.
 */
export async function initFlags(identity: string, traits: Traits): Promise<void> {
  if (!ENVIRONMENT_KEY) return;
  connected = true;
  const defaultFlags = Object.fromEntries(
    (Object.entries(FLAGS) as [FlagName, FlagDefinition][]).map(([name, f]) => [name, { enabled: f.enabled, value: f.value }])
  );
  const init = flagsmith.init({
    environmentID: ENVIRONMENT_KEY,
    api: API_URL,
    identity,
    traits,
    cacheFlags: true,
    enableAnalytics: true,
    ...(eventsAllowed(API_URL, EVENTS_URL) && {
      enableEvents: true,
      ...(EVENTS_URL && { eventProcessorConfig: { eventsApiUrl: EVENTS_URL } })
    }),
    defaultFlags,
    applicationMetadata: { name: 'provecode' },
    onChange: () => listeners.forEach(fn => fn()),
    onError: err => console.warn('Flagsmith unavailable, using cached/default flags:', err.message)
  }).catch(() => { /* reported by onError */ });
  await Promise.race([init, new Promise(resolve => setTimeout(resolve, INIT_TIMEOUT_MS))]);
  // Not startListening(): its timer leaves failed requests unhandled
  setInterval(() => {
    flagsmith.getFlags().catch(() => { /* reported by onError; keep current flags */ });
  }, POLL_INTERVAL_MS);
}

/** Whether a Flagsmith environment is configured (otherwise defaults only). */
export function flagsConnected(): boolean {
  return connected;
}

export function isEnabled(name: FlagName): boolean {
  if (!connected) return FLAGS[name].enabled;
  return flagsmith.hasFeature(name, { fallback: FLAGS[name].enabled });
}

/** Numeric remote config, clamped to [min, max]; the default if off or invalid. */
export function getNumber(name: FlagName, min: number, max: number): number {
  const fallback = Number(FLAGS[name].value);
  if (!isEnabled(name)) return fallback;
  const raw = connected ? flagsmith.getValue(name, { fallback }) : fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/** Text remote config; the default if empty. */
export function getText(name: FlagName): string {
  const fallback = String(FLAGS[name].value ?? '');
  return (connected && String(flagsmith.getValue(name, { fallback }) ?? '').trim()) || fallback;
}

/** Comma-separated remote config as a list; the default if off or empty. */
export function getList(name: FlagName): string[] {
  const fallback = String(FLAGS[name].value ?? '');
  const raw = isEnabled(name) && connected ? String(flagsmith.getValue(name, { fallback }) ?? fallback) : fallback;
  const list = raw.split(',').map(s => s.trim()).filter(Boolean);
  return list.length ? list : fallback.split(',').map(s => s.trim()).filter(Boolean);
}

export interface ExperimentSession {
  /** The version to show; the flag's default if it's off or unavailable. */
  value: string;
  /** Record an outcome for the learner who was exposed. No-op outside a running experiment. */
  track(event: string): void;
}

/**
 * Read an experiment flag and record the exposure, so call this only when the
 * learner is about to see the version. Later outcomes go to the same identity,
 * even if the learner signs in (which changes it) in between.
 */
export function startExperiment(name: FlagName): ExperimentSession {
  const fallback = String(FLAGS[name].value ?? '');
  const flag = connected ? flagsmith.getExperimentFlag(name) : null;
  const identifier = flagsmith.getContext().identity?.identifier;
  const enrolled = !!flag?.enabled && !!flag.experiment?.inExperiment && !!identifier;
  return {
    value: flag?.enabled ? String(flag.value ?? fallback) : fallback,
    track: event => {
      if (!enrolled) return;
      flagsmith.trackEvent(event, { identifier });
      void flagsmith.flushEvents(); // don't lose it if the learner leaves now
    }
  };
}

/** Update the learner's traits (for segment targeting). No-op without Flagsmith. */
export function setTraits(traits: Traits): void {
  if (connected) flagsmith.setTraits(traits).catch(() => { /* keep current flags */ });
}

/** Called whenever flag values change (initial fetch, polling, trait updates). */
export function onFlagsChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

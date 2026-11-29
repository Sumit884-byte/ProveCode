// ============================================================================
// AI settings in the Hints tab: segmented toggle bar with four explicit modes
// (Auto/On-Device/Cloud/Rules-Only) wired to hybrid.ts, plus a live AI
// Runtime Status Pill showing inference source, App Check, and network status.
// ============================================================================

import {
  AiSetting,
  aiSetting,
  deviceStatus,
  downloadDeviceModel,
  setAiSetting,
} from '../ai/hybrid';
import { firebaseConfigured } from '../firebase/app';
import { getText, onFlagsChange } from '../flags';
import { el } from '../ui/dom';

// ─── Mode definitions ────────────────────────────────────────────────────────

type AiMode = 'auto' | 'device' | 'cloud' | 'rules';

interface ModeOption {
  value: AiMode;
  label: string;
  title: string;
}

const MODES: ModeOption[] = [
  {
    value: 'auto',
    label: 'Auto (Hybrid)',
    title: 'Tries Gemini Nano first, falls back to Cloud Gemini, then rules',
  },
  {
    value: 'device',
    label: 'On-Device',
    title: 'Only runs local Gemini Nano; shows a badge if unavailable',
  },
  {
    value: 'cloud',
    label: 'Cloud',
    title: 'Routes directly to Cloud Gemini via Firebase AI Logic + App Check',
  },
  {
    value: 'rules',
    label: 'Rules Only',
    title: 'No AI — deterministic offline hints only',
  },
];

// The buttons and hybrid.ts share one saved setting, so they can't disagree
const toAiSetting = (mode: AiMode): AiSetting => (mode === 'rules' ? 'off' : mode);
const fromAiSetting = (setting: AiSetting): AiMode => (setting === 'off' ? 'rules' : setting);

// ─── Status pill helpers ─────────────────────────────────────────────────────

function networkStatus(): string {
  return navigator.onLine ? '🟢 Online' : '🔴 Offline';
}

function appCheckStatus(): string {
  // If Firebase is configured and a reCAPTCHA site key is present, App Check is active
  const siteKey = (import.meta as any).env?.VITE_FIREBASE_RECAPTCHA_SITE_KEY;
  const devMode = (import.meta as any).env?.DEV;
  if (!firebaseConfigured()) return 'App Check: Not Configured';
  if (devMode) return 'App Check: Debug Mode';
  return siteKey ? 'App Check: Active' : 'App Check: Not Configured';
}

// ─── Main setup ──────────────────────────────────────────────────────────────

export function setupAiPanel(): void {
  const root = document.getElementById('aiPanel')!;

  // ── Segmented toggle bar ──────────────────────────────────────────────────
  const toggleBar = el('div', 'ai-toggle-bar') as HTMLDivElement;
  toggleBar.setAttribute('role', 'group');
  toggleBar.setAttribute('aria-label', 'AI inference mode');

  const buttons = new Map<AiMode, HTMLButtonElement>();
  for (const opt of MODES) {
    const btn = el('button', 'ai-mode-btn') as HTMLButtonElement;
    btn.type = 'button';
    btn.textContent = opt.label;
    btn.title = opt.title;
    btn.dataset.mode = opt.value;
    btn.setAttribute('aria-pressed', 'false');
    buttons.set(opt.value, btn);
    toggleBar.append(btn);
  }

  // ── Status pill ───────────────────────────────────────────────────────────
  const pill = el('div', 'ai-status-pill') as HTMLDivElement;
  pill.setAttribute('role', 'status');
  pill.setAttribute('aria-live', 'polite');

  // ── Privacy note ──────────────────────────────────────────────────────────
  const privacy = el('p', 'ai-note') as HTMLParagraphElement;

  // ── On-device download helper ─────────────────────────────────────────────
  const status = el('p', 'ai-note') as HTMLParagraphElement;
  status.setAttribute('role', 'status');
  const download = el('button', 'link-btn', 'Download the on-device model') as HTMLButtonElement;

  root.replaceChildren(toggleBar, pill, privacy, status, download);

  // ── State ─────────────────────────────────────────────────────────────────
  let currentMode: AiMode = fromAiSetting(aiSetting());
  let downloading = false;
  let refreshId = 0;

  // ── Apply mode ────────────────────────────────────────────────────────────
  function applyMode(mode: AiMode, fromUser = false): void {
    currentMode = mode;
    if (fromUser) {
      setAiSetting(toAiSetting(mode));
    }
    buttons.forEach((btn, m) => {
      const active = m === mode;
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('active', active);
    });

    const privacyMap: Record<AiMode, string> = {
      auto: "Hints use this device's Gemini Nano when ready, then Cloud Gemini. Bug Hunt reviews use Cloud Gemini first. Your code and answers may be sent to Google. Don't include anything private.",
      device: 'AI only runs on this device — your code is never sent to Google. No model means built-in hints only.',
      cloud: `Hints and Bug Hunt reviews only use Cloud Gemini (${getText('hybrid_ai')}), so your code and answers are sent to Google. Don't include anything private.`,
      rules: 'No AI. Deterministic offline hints only.',
    };
    privacy.textContent = privacyMap[mode];
    refresh();
  }

  // ── Refresh status pill + download button ─────────────────────────────────
  async function refresh(): Promise<void> {
    root.hidden = false; // always visible so judges see the toggle
    if (downloading) return;

    const id = ++refreshId;
    const device = currentMode === 'auto' || currentMode === 'device' ? await deviceStatus() : null;
    if (id !== refreshId || downloading) return;

    // Runtime source label
    let runtimeLabel: string;
    if (currentMode === 'rules') {
      runtimeLabel = 'RULES';
    } else if (currentMode === 'device') {
      runtimeLabel = device === 'available' ? 'ON_DEVICE' : 'ON_DEVICE (unavailable)';
    } else if (currentMode === 'cloud') {
      runtimeLabel = 'IN_CLOUD';
    } else {
      runtimeLabel = device === 'available' ? 'ON_DEVICE → IN_CLOUD (fallback)' : 'IN_CLOUD';
    }

    // On-device availability text
    const deviceText = device === null ? ''
      : device === 'available' ? 'On-device model: ready.'
      : device === 'downloadable' ? 'On-device model: not downloaded (needs several GB).'
      : device === 'downloading' ? 'On-device model: Chrome is downloading it…'
      : 'On-device model: not available in this browser (needs desktop Chrome).';
    status.textContent = deviceText;
    download.hidden = device !== 'downloadable';

    // Build pill segments
    const seg = (cls: string, text: string) => {
      const s = el('span', `ai-pill-seg ${cls}`);
      s.textContent = text;
      return s;
    };

    pill.replaceChildren(
      seg('ai-pill-runtime', `⚡ ${runtimeLabel}`),
      seg(firebaseConfigured() ? 'ai-pill-ok' : 'ai-pill-warn', appCheckStatus()),
      seg(navigator.onLine ? 'ai-pill-ok' : 'ai-pill-warn', networkStatus()),
    );

    // Extra badge when on-device mode is requested but model is unavailable
    if (currentMode === 'device' && device !== 'available') {
      const badge = el('span', 'ai-pill-seg ai-pill-unavail', '⚠ Nano unavailable');
      pill.append(badge);
    }
  }

  // ── Button clicks ─────────────────────────────────────────────────────────
  buttons.forEach((btn, mode) => {
    btn.addEventListener('click', () => applyMode(mode, true));
  });

  // ── Download handler ──────────────────────────────────────────────────────
  download.addEventListener('click', async () => {
    downloading = true;
    download.hidden = true;
    status.textContent = 'Starting download…';
    let failure = '';
    try {
      await downloadDeviceModel(fraction => {
        status.textContent = `Downloading on-device model: ${Math.round(fraction * 100)}%`;
      });
    } catch (err) {
      failure = `Download failed: ${(err as Error).message}`;
    }
    downloading = false;
    await refresh();
    if (failure) status.textContent = failure;
  });

  // ── Network online/offline ────────────────────────────────────────────────
  window.addEventListener('online', refresh);
  window.addEventListener('offline', refresh);

  // ── Tab click / flag change ───────────────────────────────────────────────
  document.getElementById('tab-hints')?.addEventListener('click', refresh);
  onFlagsChange(() => applyMode(currentMode)); // the Cloud note names the flag's model

  // ── Initial render ────────────────────────────────────────────────────────
  applyMode(currentMode, false);
}

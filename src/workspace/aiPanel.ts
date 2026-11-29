// ============================================================================
// AI settings in the Hints tab: where AI may run, what that means for the
// learner's code, and the on-device model's status and download.
// ============================================================================

import { AiSetting, aiConfigured, aiSetting, deviceStatus, downloadDeviceModel, setAiSetting } from '../ai/hybrid';
import { onFlagsChange } from '../flags';
import { el } from '../ui/dom';

const PRIVACY: Record<AiSetting, string> = {
  auto: "Hints use this device's model when it's ready. Otherwise, and for reviewing Bug Hunt explanations, your code and answers may be sent to Google's Gemini. Don't include anything private.",
  device: "AI only runs on this device, so your code isn't sent to Google's Gemini. Without the model, you get built-in hints, and explanations aren't reviewed.",
  off: "No AI. You get built-in hints, and explanations aren't reviewed."
};

export function setupAiPanel(): void {
  const root = document.getElementById('aiPanel')!;
  const label = el('label', 'ai-label', 'AI help ') as HTMLLabelElement;
  const select = el('select') as HTMLSelectElement;
  select.id = 'aiSetting';
  label.htmlFor = select.id;
  for (const [value, text] of [['auto', 'Automatic'], ['device', 'On this device only'], ['off', 'Off']]) {
    select.append(new Option(text, value));
  }
  select.value = aiSetting();
  const privacy = el('p', 'ai-note');
  const status = el('p', 'ai-note');
  status.setAttribute('role', 'status');
  const download = el('button', 'link-btn', 'Download the on-device model') as HTMLButtonElement;
  const row = el('div', 'ai-row');
  row.append(label, select);
  root.replaceChildren(row, privacy, status, download);

  let downloading = false;
  let refreshId = 0;

  async function refresh(): Promise<void> {
    const id = ++refreshId;
    root.hidden = !aiConfigured();
    privacy.textContent = PRIVACY[aiSetting()];
    if (root.hidden || downloading) return;
    const device = aiSetting() === 'off' ? null : await deviceStatus();
    if (id !== refreshId || downloading) return; // something newer is showing
    status.textContent = device === null ? ''
      : device === 'available' ? 'On-device model: ready.'
      : device === 'downloadable' ? 'On-device model: not downloaded yet. It needs several GB of disk space.'
      : device === 'downloading' ? 'On-device model: Chrome is downloading it.'
      : "On-device model: not available in this browser. It needs desktop Chrome on a supported computer.";
    download.hidden = device !== 'downloadable';
  }

  select.addEventListener('change', () => {
    setAiSetting(select.value as AiSetting);
    refresh();
  });
  download.addEventListener('click', async () => {
    downloading = true;
    download.hidden = true;
    status.textContent = 'Starting the download…';
    let failure = '';
    try {
      await downloadDeviceModel(fraction => {
        status.textContent = `Downloading the on-device model: ${Math.round(fraction * 100)}%`;
      });
    } catch (err) {
      failure = `The download didn't finish: ${(err as Error).message}`;
    }
    downloading = false;
    await refresh();
    if (failure) status.textContent = failure;
  });
  document.getElementById('tab-hints')?.addEventListener('click', refresh);
  onFlagsChange(refresh);
  refresh();
}

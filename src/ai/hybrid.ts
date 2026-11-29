// ============================================================================
// Hybrid AI through Firebase AI Logic: Gemini Nano on the device (desktop
// Chrome) and Gemini in the cloud, with one schema for both.
//
//   Setting       prefer 'device'              prefer 'cloud'
//   auto          device, else cloud           cloud, else device
//   device only   device or nothing            device or nothing
//   cloud only    cloud or nothing             cloud or nothing
//   off           nothing                      nothing
//
// Failures never throw: callers get null and use their non-AI path.
// ============================================================================

import type { InferenceMode, ModelParams, OnDeviceParams } from 'firebase/ai';
import { firebaseConfigured, loadFirebaseAI } from '../firebase/app';
import { getText, isEnabled } from '../flags';

export type AiSetting = 'auto' | 'device' | 'cloud' | 'off';
export type DeviceStatus = 'available' | 'downloadable' | 'downloading' | 'unavailable';
/** Where an answer really came from, as reported by the SDK. */
export type AiSource = 'on_device' | 'in_cloud';

export interface AiAnswer<T> {
  value: T;
  source: AiSource;
}

export interface AiRequest<T> {
  prefer: 'device' | 'cloud';
  system: string;
  prompt: string;
  /** JSON Schema, enforced by both models */
  schema: Record<string, unknown>;
  /** Check the parsed answer; null rejects it and the other model is tried */
  validate: (answer: unknown) => T | null;
}

const SETTING_KEY = 'provecode.ai';
const AVAILABILITY_TIMEOUT_MS = 3000;
const REQUEST_TIMEOUT_MS = 20_000;

// What the on-device model is asked to handle; availability depends on it
const TEXT_ONLY = {
  expectedInputs: [{ type: 'text' as const, languages: ['en'] }],
  expectedOutputs: [{ type: 'text' as const, languages: ['en'] }]
};

let memorySetting: AiSetting | null = null; // if localStorage can't be used

export function aiSetting(): AiSetting {
  if (memorySetting) return memorySetting;
  try {
    const saved = localStorage.getItem(SETTING_KEY);
    return saved === 'device' || saved === 'cloud' || saved === 'off' ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

export function setAiSetting(setting: AiSetting): void {
  memorySetting = setting;
  try {
    localStorage.setItem(SETTING_KEY, setting);
  } catch {
    /* storage disabled: applies until the page closes */
  }
}

/** Whether AI could be used at all (Firebase is set up and the flag is on). */
export function aiConfigured(): boolean {
  return firebaseConfigured() && isEnabled('hybrid_ai');
}

/** Chrome's on-device model. The check can hang, so it has a time limit. */
export async function deviceStatus(): Promise<DeviceStatus> {
  const api = (self as { LanguageModel?: { availability(options: object): Promise<DeviceStatus> } }).LanguageModel;
  if (!api) return 'unavailable';
  try {
    return await withTimeout(api.availability(TEXT_ONLY), AVAILABILITY_TIMEOUT_MS);
  } catch {
    return 'unavailable';
  }
}

/** Download the on-device model. Call it from a click: Chrome requires one. */
export async function downloadDeviceModel(onProgress: (fraction: number) => void): Promise<void> {
  const { sdk, ai } = await loadFirebaseAI();
  await sdk.getGenerativeModel(ai, {
    mode: sdk.InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: { createOptions: TEXT_ONLY }
  }).initializeDeviceModel(onProgress);
}

export async function askAI<T>(request: AiRequest<T>): Promise<AiAnswer<T> | null> {
  if (!aiConfigured() || aiSetting() === 'off') return null;
  const deviceReady = aiSetting() !== 'cloud' && (await deviceStatus()) === 'available';

  for (const mode of plan(request.prefer, deviceReady)) {
    // Checked before every try, so a change of setting or flag applies at once
    const setting = aiSetting();
    if (!aiConfigured() || setting === 'off') return null;
    if (!allows(setting, mode)) continue;
    try {
      const answer = await generate(request, mode);
      if (answer) return answer;
      console.warn(`AI (${mode}) gave an unusable answer`);
    } catch (err) {
      console.warn(`AI (${mode}) failed:`, (err as Error).message);
    }
  }
  return null;
}

/** The two "only" settings never let the other model answer. */
function allows(setting: AiSetting, mode: InferenceMode): boolean {
  if (setting === 'device') return mode === 'only_on_device';
  if (setting === 'cloud') return mode === 'only_in_cloud';
  return setting === 'auto';
}

/**
 * Modes to try in order. The SDK's PREFER_* modes choose by availability, but
 * don't recover if the on-device model fails partway or its answer is
 * unusable, so the other model is also tried explicitly. Device-only tries
 * need a ready model: otherwise the SDK can go ahead without one.
 */
export function plan(prefer: 'device' | 'cloud', deviceReady: boolean): InferenceMode[] {
  if (aiSetting() === 'cloud') return ['only_in_cloud'];
  if (aiSetting() === 'device') return deviceReady ? ['only_on_device'] : [];
  if (!deviceReady) return [prefer === 'device' ? 'prefer_on_device' : 'prefer_in_cloud'];
  return prefer === 'device' ? ['prefer_on_device', 'only_in_cloud'] : ['prefer_in_cloud', 'only_on_device'];
}

async function generate<T>(request: AiRequest<T>, mode: InferenceMode): Promise<AiAnswer<T> | null> {
  const { sdk, ai } = await loadFirebaseAI();
  // The setting may have changed while Firebase loaded
  if (!allows(aiSetting(), mode)) return null;

  const inCloudParams: ModelParams = {
    model: getText('hybrid_ai'),
    systemInstruction: request.system,
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseJsonSchema: request.schema
    }
  };
  const onDeviceParams: OnDeviceParams = {
    createOptions: {
      ...TEXT_ONLY,
      initialPrompts: [{ role: 'system', content: [{ type: 'text', value: request.system }] }]
    },
    promptOptions: { responseConstraint: request.schema }
  };
  const model = sdk.getGenerativeModel(ai, { mode, inCloudParams, onDeviceParams });

  const abort = new AbortController();
  try {
    const { response } = await withTimeout(
      model.generateContent(request.prompt, { signal: abort.signal, timeout: REQUEST_TIMEOUT_MS }), REQUEST_TIMEOUT_MS);
    const source = response.inferenceSource;
    if (source !== 'on_device' && source !== 'in_cloud') return null; // never guess which model answered
    const value = request.validate(parseJson(response.text()));
    return value === null ? null : { value, source };
  } finally {
    abort.abort(); // stops a timed-out request; no effect on a finished one
  }
}

/** Models sometimes wrap JSON in a code block or add text around it. */
function parseJson(text: string): unknown {
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer = 0;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = window.setTimeout(() => reject(new Error(`No answer after ${ms / 1000}s`)), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

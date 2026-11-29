import { beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  identity: 'learner_1',
  flag: null as any,
  init: vi.fn(async () => {}),
  getFlags: vi.fn(async () => {}),
  getExperimentFlag: vi.fn(),
  trackEvent: vi.fn(),
  flushEvents: vi.fn(async () => {}),
  getContext: vi.fn()
}));
vi.mock('@flagsmith/flagsmith', () => ({ default: sdk }));

const failing = { input: '[-3,-1]', expectedOutput: '-1', actualOutput: '-3' };
const enrolled = (value: string) => ({ enabled: true, value, variant: value, experiment: { id: 1, name: 't', inExperiment: true } });

async function load(key = 'env_key') {
  vi.resetModules();
  vi.stubEnv('VITE_FLAGSMITH_ENVIRONMENT_KEY', key);
  vi.stubEnv('VITE_FLAGSMITH_API_URL', '');
  vi.stubEnv('VITE_FLAGSMITH_EVENTS_URL', '');
  const flags = await import('../../src/flags');
  const experiment = await import('../../src/workspace/failingCaseExperiment');
  vi.useFakeTimers();
  await flags.initFlags('learner_1', {});
  vi.useRealTimers();
  return { ...flags, ...experiment };
}

beforeEach(() => {
  vi.clearAllMocks();
  sdk.identity = 'learner_1';
  sdk.flag = null;
  sdk.getExperimentFlag.mockImplementation(() => sdk.flag);
  sdk.getContext.mockImplementation(() => ({ identity: { identifier: sdk.identity } }));
});

describe('Bug Hunt failing-case experiment', () => {
  it('turns events on and shows the case only in the treatment', async () => {
    const { startFailingCaseExperiment } = await load();
    expect(sdk.init).toHaveBeenCalledWith(expect.objectContaining({ enableEvents: true }));
    sdk.flag = enrolled('control');
    expect(startFailingCaseExperiment(failing).shownCase).toBeNull();
    sdk.flag = enrolled('failing_case');
    expect(startFailingCaseExperiment(failing).shownCase).toEqual(failing);
    expect(sdk.getExperimentFlag).toHaveBeenCalledTimes(2);
  });

  it('records only Proven, for the learner who was exposed', async () => {
    const { startFailingCaseExperiment } = await load();
    sdk.flag = enrolled('control');
    const experiment = startFailingCaseExperiment(failing);
    sdk.identity = 'user_signed_in_midway';
    experiment.recordVerdict('NOT_YET');
    expect(sdk.trackEvent).not.toHaveBeenCalled();
    experiment.recordVerdict('PROVEN');
    expect(sdk.trackEvent).toHaveBeenCalledExactlyOnceWith('bug_hunt_proven', { identifier: 'learner_1' });
    expect(sdk.flushEvents).toHaveBeenCalledOnce();
  });

  it('is not an exposure when there is no case to show', async () => {
    const { startFailingCaseExperiment } = await load();
    sdk.flag = enrolled('failing_case');
    const experiment = startFailingCaseExperiment({ ...failing, input: '' });
    experiment.recordVerdict('PROVEN');
    expect(experiment.shownCase).toBeNull();
    expect(sdk.getExperimentFlag).not.toHaveBeenCalled();
    expect(sdk.trackEvent).not.toHaveBeenCalled();
  });

  it('tracks nothing outside a running experiment, but still uses the flag value', async () => {
    const { startFailingCaseExperiment } = await load();
    sdk.flag = { enabled: true, value: 'failing_case' };
    const experiment = startFailingCaseExperiment(failing);
    experiment.recordVerdict('PROVEN');
    expect(experiment.shownCase).toEqual(failing);
    expect(sdk.trackEvent).not.toHaveBeenCalled();
  });

  it('hides the case without Flagsmith, or when the flag is missing or off', async () => {
    const connected = await load();
    expect(connected.startFailingCaseExperiment(failing).shownCase).toBeNull();
    sdk.flag = { ...enrolled('failing_case'), enabled: false };
    expect(connected.startFailingCaseExperiment(failing).shownCase).toBeNull();
    sdk.getExperimentFlag.mockClear();
    const offline = await load('');
    expect(offline.startFailingCaseExperiment(failing).shownCase).toBeNull();
    expect(sdk.getExperimentFlag).not.toHaveBeenCalled();
  });

  it('never sends a self-hosted setup\'s events to Flagsmith Cloud', async () => {
    const { eventsAllowed } = await load();
    expect(eventsAllowed(undefined, undefined)).toBe(true);
    expect(eventsAllowed('https://edge.api.flagsmith.com/api/v1/', undefined)).toBe(true);
    expect(eventsAllowed('http://localhost:8000/api/v1/', undefined)).toBe(false);
    expect(eventsAllowed('https://notflagsmith.com/api/v1/', undefined)).toBe(false);
    expect(eventsAllowed('http://localhost:8000/api/v1/', 'http://localhost:8000/api/')).toBe(true);
  });
});

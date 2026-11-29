// Sends SIMULATED Bug Hunt visits to the bug_hunt_failing_case experiment.
//
// No real learners are involved. Flagsmith really assigns each visitor a
// version, but you choose how often each version succeeds. The results show
// that the experiment works end to end; they say NOTHING about whether
// showing the failing test helps anyone. Always label them as simulated.
//
//   npm run experiment:simulate -- --visitors 400 --control-rate 0.4 --failing-case-rate 0.5
//   (add --send to really send; without it, this only prints the plan)
//
// Use a separate Flagsmith environment, with its own copy of the experiment:
//   FLAGSMITH_SIMULATION_ENVIRONMENT_KEY   its client-side key (required)
//   FLAGSMITH_SIMULATION_API_URL           self-hosted only, with ..._EVENTS_URL
//   FLAGSMITH_SIMULATION_EVENTS_URL
import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createFlagsmithInstance } from '@flagsmith/flagsmith/isomorphic';

const FLAG = 'bug_hunt_failing_case';
const EVENT = 'bug_hunt_proven'; // same as src/workspace/failingCaseExperiment.ts
const BATCH = 10;

function fail(message) {
  console.error(message);
  process.exit(1);
}

const { values: args } = parseArgs({
  options: {
    visitors: { type: 'string', default: '400' },
    'control-rate': { type: 'string' },
    'failing-case-rate': { type: 'string' },
    send: { type: 'boolean', default: false }
  }
});
const visitors = Number(args.visitors);
const rates = { control: Number(args['control-rate']), failing_case: Number(args['failing-case-rate']) };
if (!Number.isInteger(visitors) || visitors < 1 || visitors > 5000) fail('--visitors must be a whole number from 1 to 5000.');
if (Object.values(rates).some(r => !(r >= 0 && r <= 1))) {
  fail('Choose --control-rate and --failing-case-rate, each from 0 to 1. They are assumptions, not findings.');
}

const runId = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
console.log(`SIMULATED traffic (run ${runId}): ${visitors} made-up visitors, no real learners.`);
console.log(`Assumed success rates: control ${rates.control}, failing_case ${rates.failing_case}.`);
if (!args.send) {
  console.log('Nothing was sent. Add --send to send it.');
  process.exit(0);
}

/** The key the real app uses, so simulated visits never go to the same environment. */
function appKeys() {
  const keys = [process.env.VITE_FLAGSMITH_ENVIRONMENT_KEY];
  for (const file of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    if (!existsSync(file)) continue;
    const m = /^\s*VITE_FLAGSMITH_ENVIRONMENT_KEY\s*=\s*(.*?)\s*$/m.exec(readFileSync(file, 'utf8'));
    if (m) keys.push(m[1].replace(/^["']|["']$/g, ''));
  }
  return keys.filter(Boolean);
}

const environmentID = process.env.FLAGSMITH_SIMULATION_ENVIRONMENT_KEY;
const api = process.env.FLAGSMITH_SIMULATION_API_URL || undefined;
const eventsApiUrl = process.env.FLAGSMITH_SIMULATION_EVENTS_URL || undefined;
if (!environmentID) fail('Set FLAGSMITH_SIMULATION_ENVIRONMENT_KEY to a separate environment for simulated traffic.');
if (appKeys().includes(environmentID)) fail("That's the app's own environment. Use a separate one, so simulated visits can't mix with real learners.");
if (!!api !== !!eventsApiUrl) fail('Set both FLAGSMITH_SIMULATION_API_URL and FLAGSMITH_SIMULATION_EVENTS_URL, or neither.');

const totals = {};
let notEnrolled = 0;

async function visit(n) {
  const client = createFlagsmithInstance();
  await client.init({
    environmentID, api,
    identity: `simulated_${runId}_${n}`,
    traits: { simulated: true, simulation_run: runId },
    enableEvents: true,
    ...(eventsApiUrl && { eventProcessorConfig: { eventsApiUrl } })
  });
  // Same steps as the app: read the flag (records the exposure), then the outcome
  const flag = client.getExperimentFlag(FLAG);
  if (!flag?.enabled || !flag.experiment?.inExperiment || !(flag.value in rates)) {
    notEnrolled++;
  } else {
    const total = totals[flag.value] ??= { exposed: 0, proven: 0 };
    total.exposed++;
    if (Math.random() < rates[flag.value]) {
      client.trackEvent(EVENT);
      total.proven++;
    }
  }
  await client.close(15_000);
}

for (let i = 0; i < visitors; i += BATCH) {
  const batch = Array.from({ length: Math.min(BATCH, visitors - i) }, (_, j) => visit(i + j));
  const failed = (await Promise.allSettled(batch)).find(r => r.status === 'rejected');
  if (failed) fail(`Stopped after about ${i} visitors: ${failed.reason?.message ?? failed.reason}`);
  if (i === 0 && notEnrolled === batch.length) {
    fail(`None of the first ${batch.length} visitors entered the experiment. Check that it's running, its rollout is above 0%, and ${FLAG} has a variation whose key and value are both failing_case.`);
  }
}

console.log('Events generated (Flagsmith has the final count, because a delivery can fail):');
console.table(totals);
if (notEnrolled) console.log(`${notEnrolled} visitors weren't in the experiment.`);

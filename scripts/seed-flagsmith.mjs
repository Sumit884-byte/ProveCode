// Creates ProveCode's feature flags (src/flags/flags.json) in a Flagsmith project,
// with their defaults and descriptions. Idempotent: existing flags are left
// as they are. Multivariate flags are skipped: their variations need keys, so
// create them with the Flagsmith CLI (see README). Works with Flagsmith Cloud and self-hosted servers.
//
//   FLAGSMITH_ADMIN_API_KEY=... FLAGSMITH_PROJECT_ID=... npm run flags:seed
//   npm run flags:seed -- --dry-run      # show what would be created
//
// Reads .env.local if present. The admin key is an organisation API key
// (Organisation settings > API Keys); never put it in a VITE_ variable.
import { readFileSync, existsSync } from 'node:fs';

for (const file of ['.env.local', '.env']) {
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const dryRun = process.argv.includes('--dry-run');
const flags = JSON.parse(readFileSync(new URL('../src/flags/flags.json', import.meta.url), 'utf8'));
const api = (process.env.FLAGSMITH_API_URL || process.env.VITE_FLAGSMITH_API_URL || 'https://api.flagsmith.com/api/v1/').replace(/\/?$/, '/');
const key = process.env.FLAGSMITH_ADMIN_API_KEY;
const project = process.env.FLAGSMITH_PROJECT_ID;

if (dryRun) {
  for (const [name, f] of Object.entries(flags)) {
    if (f.variants) { console.log(`would skip ${name} (multivariate: see README)`); continue; }
    console.log(`would create ${name} (enabled: ${f.enabled}${f.value != null ? `, value: ${f.value}` : ''})`);
  }
  process.exit(0);
}
if (!key || !project) {
  console.error('Set FLAGSMITH_ADMIN_API_KEY and FLAGSMITH_PROJECT_ID (e.g. in .env.local). See .env.example.');
  process.exit(1);
}

const headers = { Authorization: `Api-Key ${key}`, 'Content-Type': 'application/json' };
const res = await fetch(`${api}projects/${project}/features/?page_size=999`, { headers });
if (!res.ok) {
  console.error(`Couldn't list features in project ${project}: HTTP ${res.status} ${await res.text()}`);
  process.exit(1);
}
const existing = new Set((await res.json()).results.map(f => f.name));

for (const [name, f] of Object.entries(flags)) {
  if (existing.has(name)) { console.log(`✓ ${name} (exists, left unchanged)`); continue; }
  if (f.variants) { console.log(`- ${name} skipped (multivariate: create it with the Flagsmith CLI, see README)`); continue; }
  const create = await fetch(`${api}projects/${project}/features/`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name,
      description: f.description,
      default_enabled: f.enabled,
      initial_value: f.value == null ? null : String(f.value),
      type: 'STANDARD'
    })
  });
  if (create.ok) console.log(`+ ${name} created`);
  else { console.error(`✗ ${name}: HTTP ${create.status} ${await create.text()}`); process.exitCode = 1; }
}

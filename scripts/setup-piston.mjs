// Installs the language runtimes ProveCode runs code in, into the Piston
// container started by `docker compose up -d` (see docker-compose.yml).
// Idempotent: already-installed runtimes are skipped.
const PISTON = process.env.PISTON_URL ?? 'http://127.0.0.1:2000';
const RUNTIMES = [
  ['node', '20.11.1'],      // JavaScript
  ['typescript', '5.0.3'],
  ['python', '3.12.0'],
  ['java', '15.0.2'],
  ['gcc', '10.2.0']         // C++
];

async function waitForApi() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${PISTON}/api/v2/runtimes`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 1000));
  }
  throw new Error(`Piston is not reachable at ${PISTON}. Is Docker running? Try: docker compose up -d`);
}

await waitForApi();
const packages = await (await fetch(`${PISTON}/api/v2/packages`)).json();
for (const [language, version] of RUNTIMES) {
  const pkg = packages.find(p => p.language === language && p.language_version === version);
  if (pkg?.installed) { console.log(`✓ ${language} ${version} (already installed)`); continue; }
  process.stdout.write(`… installing ${language} ${version}`);
  const res = await fetch(`${PISTON}/api/v2/packages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language, version })
  });
  const body = await res.json();
  console.log(res.ok ? `\r✓ ${language} ${version}          ` : `\r✗ ${language} ${version}: ${body.message}`);
  if (!res.ok) process.exitCode = 1;
}

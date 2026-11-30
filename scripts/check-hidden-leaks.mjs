#!/usr/bin/env node
// ============================================================================
// Scan the production build (dist/) for hidden-test data.
//   npm run build && npm run check:leaks
// Exit codes: 0 clean, 1 leaks found, 2 dist/ missing.
//
// It checks for fixture paths, the hidden-fixture variable, the synthetic
// hidden fixture's arguments and source maps. With PROVECODE_HIDDEN_DIR set, it also checks
// the arguments of the real fixtures there, reporting only marker ids, never
// values.
//
// This is a guard against accidents, not proof of security.
// ============================================================================

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const SYNTHETIC_FIXTURE = join(ROOT, "tests", "fixtures", "prob-001.hidden.synthetic.json");

/**
 * Strings that must never be in the build. (Public suite case ids used to be
 * listed too, as a sign the suite module was bundled. Submit now bundles the
 * public suite on purpose: it's public by definition and holds no hidden
 * cases, so those markers would only report a false leak.)
 */
export const STATIC_MARKERS = [
  { id: "fixture-path", text: "server/fixtures" },
  { id: "hidden-fixture-file", text: "hidden.json" },
  { id: "synthetic-fixture-file", text: "hidden.synthetic" },
  { id: "hidden-dir-variable", text: "PROVECODE_HIDDEN_DIR" }
];

const squash = text => text.replace(/\s+/g, "");

/** One marker per case argument (whitespace removed, so formatting doesn't matter). */
export function fixtureMarkers(file, label) {
  const { cases = [] } = JSON.parse(readFileSync(file, "utf8"));
  return cases.flatMap(c => (c.args ?? [])
    .map(squash)
    .filter(arg => arg.length >= 6) // too short to tell apart from ordinary code
    .map((arg, i) => ({ id: `${label}:${c.id}:arg${i}`, text: arg, squashed: true })));
}

export function listFiles(dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

/** Findings as { file, marker } (marker ids only, never values). */
export function scanDist(distDir, markers) {
  const findings = [];
  for (const file of listFiles(distDir)) {
    const rel = relative(distDir, file).replace(/\\/g, "/");
    if (rel.endsWith(".map")) findings.push({ file: rel, marker: "source-map" });
    const text = readFileSync(file, "utf8");
    const squashed = squash(text);
    for (const m of markers) {
      if ((m.squashed ? squashed : text).includes(m.text)) findings.push({ file: rel, marker: m.id });
    }
  }
  return findings;
}

/** Markers for real fixtures in PROVECODE_HIDDEN_DIR (if set). */
export function privateMarkers(dir = process.env.PROVECODE_HIDDEN_DIR) {
  if (!dir || !existsSync(dir)) return [];
  return listFiles(dir).filter(f => f.endsWith(".json")).flatMap((f, i) => fixtureMarkers(f, `private${i}`));
}

function main() {
  const dist = join(ROOT, "dist");
  if (!existsSync(dist)) {
    console.error("dist/ not found. Run `npm run build` first.");
    process.exit(2);
  }
  const priv = privateMarkers();
  const markers = [...STATIC_MARKERS, ...fixtureMarkers(SYNTHETIC_FIXTURE, "synthetic"), ...priv];
  const findings = scanDist(dist, markers);
  console.log(`Scanned ${listFiles(dist).length} files in dist/ for ${markers.length} markers`
    + ` (${priv.length} from PROVECODE_HIDDEN_DIR${process.env.PROVECODE_HIDDEN_DIR ? "" : ", which isn't set"}).`);
  if (findings.length === 0) {
    console.log("No hidden-test data, fixture paths, suite code or source maps found.");
    return;
  }
  for (const f of findings) console.error(`LEAK  ${f.file}  (${f.marker})`);
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

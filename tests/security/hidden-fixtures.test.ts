// Guards against hidden-test data reaching the browser or the public
// repository. These are checks against ACCIDENTS. They don't make
// client-side verification secure: nothing can, since the learner controls
// the browser. Real trust needs the Phase 3 server.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
import { DEV_SERVER_DENY, PROJECT_SERVER_DIR } from "../../vite.config";
import { ROOT, STATIC_MARKERS, SYNTHETIC_FIXTURE, fixtureMarkers, listFiles, scanDist } from "../../scripts/check-hidden-leaks.mjs";

const README_MARKER = "PROVECODE-FIXTURE-README-MARKER";
const VITE_DEFAULT_DENY = ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**'];

/** Files a browser build or dev server could reach. */
function clientReachableFiles(): string[] {
  const dirs = ["src", "api", "public"].map(d => join(ROOT, d)).filter(existsSync);
  const files = dirs.flatMap(d => listFiles(d) as string[]);
  for (const f of ["index.html", "vite.config.ts"]) if (existsSync(join(ROOT, f))) files.push(join(ROOT, f));
  return files.filter(f => /\.(ts|tsx|js|mjs|cjs|json|html|css)$/.test(f));
}

describe("static: client-reachable code never refers to hidden fixtures", () => {
  const files = clientReachableFiles();
  const synthetic = fixtureMarkers(SYNTHETIC_FIXTURE, "synthetic") as { id: string; text: string }[];

  it("scans src/, api/, public/ (if present), index.html and vite.config.ts", () => {
    expect(files.some(f => f.includes(`${join("src", "main.ts")}`))).toBe(true);
    expect(files.some(f => f.endsWith("vite.config.ts"))).toBe(true);
    expect(files.some(f => f.includes(`${join("api", "leetcode.ts")}`))).toBe(true);
  });

  it("has no fixture paths, hidden-fixture variables, fixture globs or fixture values", () => {
    const forbidden: [string, RegExp][] = [
      ["fixture path", /server[\\/]+fixtures/],
      ["hidden fixture file", /\.hidden\.(json|synthetic)/],
      ["hidden-dir variable", /PROVECODE_HIDDEN_DIR/],
      ["glob over server/", /import\.meta\.glob\s*\([^)]*server/],
      ["fs read of server/", /readFileSync\s*\([^)]*server/]
    ];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const [name, pattern] of forbidden) expect(pattern.test(text), `${name} in ${file}`).toBe(false);
      const squashed = text.replace(/\s+/g, "");
      for (const m of synthetic) expect(squashed.includes(m.text), `${m.id} in ${file}`).toBe(false);
    }
  });

  it("browser code never declares itself the trusted runner", () => {
    for (const file of files.filter(f => f.includes(`${join(ROOT, "src")}`))) {
      expect(/trustedRunner\s*[:=]\s*(true|!0)/.test(readFileSync(file, "utf8")), file).toBe(false);
    }
  });
});

describe("Vite config", () => {
  it("keeps every Vite default deny pattern and adds this project's server/ (anchored, not any folder named server)", () => {
    for (const pattern of VITE_DEFAULT_DENY) expect(DEV_SERVER_DENY).toContain(pattern);
    expect(PROJECT_SERVER_DIR.toLowerCase()).toBe(`${ROOT.replace(/\\/g, "/")}/server`.toLowerCase());
    expect(DEV_SERVER_DENY).toContain(PROJECT_SERVER_DIR);
    expect(DEV_SERVER_DENY).toContain(`${PROJECT_SERVER_DIR}/**`);
    expect(DEV_SERVER_DENY).not.toContain("**/server/**");
  });
});

describe("Vite dev server (really started)", () => {
  let server: ViteDevServer;
  let base = "";

  beforeAll(async () => {
    server = await createServer({
      configFile: join(ROOT, "vite.config.ts"),
      root: ROOT,
      logLevel: "silent",
      server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true, include: [] }
    });
    await server.listen();
    base = (server.resolvedUrls?.local[0] ?? "").replace(/\/$/, "");
    expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  }, 60_000);

  afterAll(async () => { await server?.close(); });

  const get = async (path: string) => {
    const response = await fetch(base + path);
    return { status: response.status, body: await response.text() };
  };

  it("serves ordinary project files (the control, so a refusal below means something)", async () => {
    const control = await get("/docs/roadmap/README.md?raw");
    expect(control.status).toBe(200);
    expect(control.body).toContain("ProveCode roadmap");
  }, 30_000);

  it("refuses everything under server/, by every URL form", async () => {
    const posixRoot = ROOT.replace(/\\/g, "/").replace(/^\/?/, "/");
    const paths = [
      "/server/fixtures/README.md",
      "/server/fixtures/README.md?raw",
      "/server/fixtures/README.md?import",
      "/server/fixtures/README.md?url",
      `/@fs${posixRoot}/server/fixtures/README.md`,
      `/@fs${posixRoot}/server/fixtures/README.md?raw`
    ];
    for (const path of paths) {
      const { status, body } = await get(path);
      expect(body.includes(README_MARKER), `${path} returned the file (HTTP ${status})`).toBe(false);
    }
  }, 30_000);
});

describe("git", () => {
  const checkIgnore = (path: string) => spawnSync("git", ["check-ignore", "-q", path], { cwd: ROOT });

  it("ignores anything put in server/fixtures/ except its README", ctx => {
    const probe = checkIgnore("server/fixtures/any-problem.hidden.json");
    if (probe.error || probe.status === 128) ctx.skip(); // git isn't available here
    expect(probe.status).toBe(0);  // ignored
    expect(checkIgnore("server/fixtures/README.md").status).toBe(1); // not ignored
  });
});

describe("production build (dist/)", () => {
  const dist = join(ROOT, "dist");
  const built = existsSync(dist) && statSync(dist).isDirectory();

  it.skipIf(!built)("contains no hidden data, fixture paths or source maps (run `npm run build` first)", () => {
    const markers = [...STATIC_MARKERS, ...fixtureMarkers(SYNTHETIC_FIXTURE, "synthetic")];
    expect(scanDist(dist, markers)).toEqual([]);
  });

  it("the scanner really detects a planted leak", () => {
    const markers = fixtureMarkers(SYNTHETIC_FIXTURE, "synthetic") as { id: string; text: string; squashed: boolean }[];
    expect(markers.length).toBeGreaterThan(0);
    // The fixture itself must be reported when scanned as if it were build output
    const findings = scanDist(join(ROOT, "tests", "fixtures"), markers);
    expect(findings.length).toBeGreaterThan(0);
  });
});

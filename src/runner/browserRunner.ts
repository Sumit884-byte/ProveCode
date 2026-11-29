// ============================================================================
// Runs JavaScript in the browser, for hosted builds without a Piston server
// (VITE_RUNNER=browser). The learner's code is kept apart from the app:
//   1. An iframe with sandbox="allow-scripts" (and NOT allow-same-origin) has
//      its own opaque origin, so it can't reach the page or its storage.
//   2. Its CSP blocks network access. The worker inherits it.
//   3. The code runs in a worker, so an endless loop can't freeze the page.
//      Removing the iframe stops it.
// Results come from the learner's own browser, so they can be faked there.
// ============================================================================

/** The same shape as Piston's run result. */
export interface BrowserRun {
  stdout: string;
  stderr: string;
  /** "TO" = timed out, "OL" = too much output */
  status: "TO" | "OL" | null;
}

const START_TIMEOUT_MS = 10_000;
const MAX_OUTPUT = 1_000_000; // characters

const CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:";

const WORKER = `
self.onmessage = event => {
  const { source, stdin } = event.data;
  const post = self.postMessage.bind(self);
  let stdout = '';
  const show = value => typeof value === 'string' ? value : JSON.stringify(value);
  console.log = (...values) => { if (stdout.length <= ${MAX_OUTPUT}) stdout += values.map(show).join(' ') + '\\n'; };
  console.error = console.warn = console.info = console.debug = console.table = () => {};
  // The test driver reads its input the way it does on Node
  self.require = name => {
    if (name === 'fs') return { readFileSync: () => stdin };
    throw new Error('require("' + name + '") is not available');
  };
  post({ type: 'started' });
  let stderr = '';
  try {
    (0, eval)(source + '\\n//# sourceURL=solution.js');
  } catch (error) {
    stderr = String((error && error.stack) || error);
  }
  const tooLong = stdout.length > ${MAX_OUTPUT};
  post({ type: 'done', stdout: tooLong ? '' : stdout, stderr: stderr.slice(0, 10000), status: tooLong ? 'OL' : null });
};`;

const FRAME = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<script>
addEventListener('message', event => {
  if (event.source !== parent) return;
  const send = message => parent.postMessage(message, '*');
  try {
    const url = URL.createObjectURL(new Blob([${JSON.stringify(WORKER)}], { type: 'text/javascript' }));
    const worker = new Worker(url);
    worker.onmessage = e => send(e.data);
    worker.onerror = e => { e.preventDefault(); send({ type: 'failed' }); };
    worker.postMessage(event.data);
  } catch (error) {
    send({ type: 'failed' });
  }
}, { once: true });
<\/script>`;

/** Rejects only if the sandbox itself can't start. */
export function runInBrowser(source: string, stdin: string, timeoutMs: number): Promise<BrowserRun> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts"); // before it loads; never add allow-same-origin
    frame.hidden = true;
    frame.title = "Code sandbox";
    frame.srcdoc = FRAME;
    let started = false;

    const finish = (settle: () => void) => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      frame.remove(); // also stops the worker
      settle();
    };
    const fail = () => finish(() => reject(new Error("The browser's code sandbox couldn't start.")));
    let timer = window.setTimeout(fail, START_TIMEOUT_MS);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      // Anything from the frame is untrusted: the learner's code can send it
      const message = event.data ?? {};
      if (message.type === "started" && !started) {
        started = true;
        clearTimeout(timer);
        timer = window.setTimeout(() => finish(() => resolve({ stdout: "", stderr: "", status: "TO" })), timeoutMs);
      } else if (message.type === "done") {
        const text = (value: unknown) => (typeof value === "string" ? value : "");
        const tooLong = message.status === "OL" || text(message.stdout).length > MAX_OUTPUT + 1000;
        finish(() => resolve(tooLong
          ? { stdout: "", stderr: "", status: "OL" }
          : { stdout: text(message.stdout), stderr: text(message.stderr).slice(0, 10_000), status: null }));
      } else if (message.type === "failed") {
        fail();
      }
    };
    window.addEventListener("message", onMessage);
    frame.addEventListener("load", () => frame.contentWindow?.postMessage({ source, stdin }, "*"), { once: true });
    document.body.append(frame);
  });
}

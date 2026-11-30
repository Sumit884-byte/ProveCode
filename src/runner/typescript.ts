// ============================================================================
// TypeScript: type-check and compile in the browser with Monaco's TypeScript
// worker, then run the JavaScript on Piston's Node runtime. (Piston's own
// TypeScript runs `tsc *.ts` with no options, i.e. a pre-ES2015 target where
// even iterating a Map fails to compile.)
// ============================================================================

// @ts-ignore -- monaco-editor ships global typings, not module typings
import * as monaco from 'monaco-editor';
import { isolateTypeScript, stripModuleMarker } from './tsIsolation';

/** Types LeetCode provides to TypeScript solutions without imports. */
const LEETCODE_TYPES = `
declare const console: {
  log(...data: any[]): void;
  error(...data: any[]): void;
  warn(...data: any[]): void;
  info(...data: any[]): void;
  debug(...data: any[]): void;
  table(...data: any[]): void;
};
declare class ListNode {
  val: number;
  next: ListNode | null;
  constructor(val?: number, next?: ListNode | null);
}
declare class TreeNode {
  val: number;
  left: TreeNode | null;
  right: TreeNode | null;
  constructor(val?: number, left?: TreeNode | null, right?: TreeNode | null);
}
`;

let configured = false;

/** Configure the editor's TypeScript like LeetCode's: modern lib, LeetCode types. */
export function configureTypeScript(): void {
  if (configured) return;
  configured = true;
  const ts = monaco.typescript;
  ts.typescriptDefaults.setCompilerOptions({
    target: ts.ScriptTarget.ES2020,
    lib: ['es2022'],
    module: ts.ModuleKind.CommonJS,
    allowNonTsExtensions: true,
    strict: false,
    noImplicitAny: false
  });
  ts.typescriptDefaults.addExtraLib(LEETCODE_TYPES, 'file:///leetcode-types.d.ts');
}

export type CompileResult = { ok: true; js: string } | { ok: false; errors: string };

let runCounter = 0;

export async function compileTypeScript(code: string): Promise<CompileResult> {
  configureTypeScript();
  const uri = monaco.Uri.parse(`file:///run-${++runCounter}.ts`);
  // A module, so its declarations can't clash with the editor's own model,
  // which is in the same TypeScript program (see tsIsolation.ts)
  const isolated = isolateTypeScript(code);
  const model = monaco.editor.createModel(isolated.source, 'typescript', uri);
  try {
    const getWorker = await monaco.typescript.getTypeScriptWorker();
    const worker = await getWorker(uri);
    const file = uri.toString();
    const diagnostics = [
      ...(await worker.getSyntacticDiagnostics(file)),
      ...(await worker.getSemanticDiagnostics(file))
    ];
    if (diagnostics.length) {
      const errors = diagnostics.map((d: any) => {
        const pos = d.start != null ? model.getPositionAt(d.start) : null;
        const where = pos ? `Line ${pos.lineNumber}: ` : '';
        return `${where}${flatten(d.messageText)}`;
      }).join('\n');
      return { ok: false, errors };
    }
    const output = await worker.getEmitOutput(file);
    const js = output.outputFiles.find((f: any) => f.name.endsWith('.js'))?.text;
    return js != null ? { ok: true, js: stripModuleMarker(js, isolated) } : { ok: false, errors: 'TypeScript produced no output.' };
  } finally {
    model.dispose();
  }
}

function flatten(message: any): string {
  if (typeof message === 'string') return message;
  let text = message.messageText;
  for (const next of message.next ?? []) text += '\n  ' + flatten(next);
  return text;
}

// ============================================================================
// Monaco's web workers. In production builds, Vite embeds Monaco's main
// worker without the files it imports, so it can't start. `?worker` bundles
// it properly. With getWorker set, Monaco doesn't choose any worker itself,
// so every language the app uses has to be covered here.
// ============================================================================

import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import TypeScriptWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';

(self as { MonacoEnvironment?: object }).MonacoEnvironment = {
  getWorker(_moduleId: string, label: string): Worker {
    return label === 'typescript' || label === 'javascript' ? new TypeScriptWorker() : new EditorWorker();
  }
};

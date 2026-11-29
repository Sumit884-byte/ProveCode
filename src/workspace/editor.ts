// ============================================================================
// Monaco code editor: theme, options, phone-friendly wrapping and the
// line/column readout in the code panel's status bar.
// ============================================================================

// @ts-ignore -- monaco-editor ships global typings, not module typings
import * as monaco from 'monaco-editor';
import './monacoWorkers'; // before any editor is created
import { configureTypeScript } from '../runner/typescript';

export function createEditor(container: HTMLElement, initialValue: string): any {
  monaco.editor.defineTheme('provecode-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#262626',
      'editor.lineHighlightBackground': '#2f2f2f',
      'editorLineNumber.foreground': '#6b6b6b',
      'editorLineNumber.activeForeground': '#eff1f6',
      'editorGutter.background': '#262626'
    }
  });

  const editor = monaco.editor.create(container, {
    value: initialValue,
    language: "typescript",
    theme: "provecode-dark",
    automaticLayout: true,
    fontSize: 14,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    padding: { top: 10 },
    renderLineHighlight: "line"
  });

  // Narrow screens: wrap long lines instead of scrolling sideways
  const narrowScreen = window.matchMedia('(max-width: 600px)');
  const fitEditorToScreen = () => editor.updateOptions({
    wordWrap: narrowScreen.matches ? 'on' : 'off',
    fontSize: narrowScreen.matches ? 13 : 14,
    lineNumbersMinChars: narrowScreen.matches ? 3 : 5,
    folding: !narrowScreen.matches
  });
  fitEditorToScreen();
  narrowScreen.addEventListener('change', fitEditorToScreen);

  configureTypeScript();

  const cursorPos = document.getElementById('cursorPos');
  editor.onDidChangeCursorPosition((e: any) => {
    if (cursorPos) cursorPos.textContent = `Ln ${e.position.lineNumber}, Col ${e.position.column}`;
  });

  return editor;
}

/** Switch the editor's syntax highlighting and checking to a language. */
export function setEditorLanguage(editor: any, language: string): void {
  monaco.editor.setModelLanguage(editor.getModel(), language);
}

/** LeetCode's shortcuts: Ctrl/Cmd + ' runs, Ctrl/Cmd + Enter submits. */
export function addRunSubmitShortcuts(editor: any, run: () => void, submit: () => void): void {
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Quote, run);
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, submit);
  document.addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey) || document.body.classList.contains('view-catalog')) return;
    if (e.key === "'") { e.preventDefault(); run(); }
    else if (e.key === 'Enter') { e.preventDefault(); submit(); }
  });
}

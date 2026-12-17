import { indentWithTab } from '@codemirror/commands';
import { LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { Compartment, EditorState } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { useEffect, useRef } from 'react';

/**
 * Code-editor (CodeMirror) met kleuren per taal. Wordt pas geladen als je een bestand opent,
 * zodat de rest van RawendOS snel blijft.
 */
export default function CodeEditor({ value, fileName, dark, onChange, onSave }: { value: string; fileName: string; dark: boolean; onChange: (v: string) => void; onSave: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef({ onChange, onSave });
  handlers.current = { onChange, onSave };
  const language = useRef(new Compartment());
  const theme = useRef(new Compartment());

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          keymap.of([
            indentWithTab,
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                handlers.current.onSave();
                return true;
              },
            },
          ]),
          language.current.of([]),
          theme.current.of(dark ? oneDark : []),
          EditorView.updateListener.of((u) => u.docChanged && handlers.current.onChange(u.state.doc.toString())),
          EditorView.theme({
            '&': { height: '100%', fontSize: '13px', backgroundColor: 'transparent' },
            '.cm-scroller': { fontFamily: "'JetBrains Mono Variable', ui-monospace, monospace" },
            '.cm-gutters': { backgroundColor: 'transparent', border: 'none' },
          }),
        ],
      }),
    });
    view.current = v;
    // Taal herkennen aan de bestandsnaam (bv. .ts, .yml, Dockerfile) en lui laden.
    const desc = LanguageDescription.matchFilename(languages, fileName);
    if (desc) void desc.load().then((support) => v.dispatch({ effects: language.current.reconfigure(support) }));
    v.focus();
    return () => v.destroy();
    // Alleen bij een ander bestand opnieuw opbouwen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileName]);

  useEffect(() => {
    view.current?.dispatch({ effects: theme.current.reconfigure(dark ? oneDark : []) });
  }, [dark]);

  return <div ref={host} className="h-full min-h-0 overflow-hidden" />;
}

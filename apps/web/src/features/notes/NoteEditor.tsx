import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Markdown } from '@tiptap/markdown';
import { Placeholder } from '@tiptap/extensions';
import { Bold, Heading1, Heading2, Italic, List, ListChecks, ListOrdered, Redo2, Strikethrough, Undo2 } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

function Tool({ on, active, label, children, disabled }: { on: () => void; active?: boolean; label: string; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={on}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cn('grid size-8 shrink-0 place-items-center rounded-lg transition-colors disabled:opacity-35 [&_svg]:size-4', active ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-sunken hover:text-fg')}
    >
      {children}
    </button>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      h1: e.isActive('heading', { level: 1 }),
      h2: e.isActive('heading', { level: 2 }),
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      undo: e.can().undo(),
      redo: e.can().redo(),
    }),
  });
  const c = () => editor.chain().focus();
  return (
    <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]" role="toolbar" aria-label="Opmaak">
      <Tool label="Grote kop" active={s.h1} on={() => c().toggleHeading({ level: 1 }).run()}>
        <Heading1 />
      </Tool>
      <Tool label="Kleine kop" active={s.h2} on={() => c().toggleHeading({ level: 2 }).run()}>
        <Heading2 />
      </Tool>
      <span className="mx-1 h-5 w-px shrink-0 bg-line" />
      <Tool label="Vet (Ctrl+B)" active={s.bold} on={() => c().toggleBold().run()}>
        <Bold />
      </Tool>
      <Tool label="Schuin (Ctrl+I)" active={s.italic} on={() => c().toggleItalic().run()}>
        <Italic />
      </Tool>
      <Tool label="Doorhalen" active={s.strike} on={() => c().toggleStrike().run()}>
        <Strikethrough />
      </Tool>
      <span className="mx-1 h-5 w-px shrink-0 bg-line" />
      <Tool label="Opsomming" active={s.bullet} on={() => c().toggleBulletList().run()}>
        <List />
      </Tool>
      <Tool label="Genummerde lijst" active={s.ordered} on={() => c().toggleOrderedList().run()}>
        <ListOrdered />
      </Tool>
      <Tool label="Afvinklijst" active={s.task} on={() => c().toggleTaskList().run()}>
        <ListChecks />
      </Tool>
      <span className="mx-1 h-5 w-px shrink-0 bg-line" />
      <Tool label="Ongedaan maken" disabled={!s.undo} on={() => c().undo().run()}>
        <Undo2 />
      </Tool>
      <Tool label="Opnieuw" disabled={!s.redo} on={() => c().redo().run()}>
        <Redo2 />
      </Tool>
    </div>
  );
}

/**
 * Editor voor notities. Bewaart als Markdown (leesbaar, ook als .md te downloaden).
 * `docKey` wisselt als je een andere notitie opent; dan wordt de inhoud vervangen.
 */
export function NoteEditor({ docKey, markdown, onChange, editorRef }: { docKey: string; markdown: string; onChange: (md: string) => void; editorRef?: { current: Editor | null } }) {
  const change = useRef(onChange);
  change.current = onChange;
  const editor = useEditor({
    extensions: [StarterKit.configure({ link: { openOnClick: true, autolink: true } }), TaskList, TaskItem.configure({ nested: true }), Markdown, Placeholder.configure({ placeholder: 'Begin met typen…' })],
    content: markdown,
    contentType: 'markdown',
    immediatelyRender: true,
    editorProps: { attributes: { class: 'note-editor min-h-full outline-none', 'aria-label': 'Notitie' } },
    onUpdate: ({ editor: e }) => change.current(e.getMarkdown()),
  });

  useEffect(() => {
    if (editorRef) editorRef.current = editor;
  }, [editor, editorRef]);

  useEffect(() => {
    // Verschijnt de pagina traag, dan heeft Tiptap deze editor al opgeruimd en maakt het een nieuwe, met de juiste inhoud.
    if (!editor || editor.isDestroyed) return;
    editor.commands.setContent(markdown, { contentType: 'markdown', emitUpdate: false });
  }, [docKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!editor) return null;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <Toolbar editor={editor} />
      <div className="min-h-0 flex-1 cursor-text overflow-y-auto pr-1 [scrollbar-width:thin]" onClick={(e) => e.target === e.currentTarget && editor.commands.focus('end')}>
        <EditorContent editor={editor} className="h-full" />
      </div>
    </div>
  );
}

export default NoteEditor;

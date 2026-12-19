import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  ClipboardPaste,
  Copy,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Server,
  Settings2,
  SquareTerminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import type { QuickCommand, TerminalSession, TerminalTarget } from '@rawendos/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { ActionMenu } from '@/components/ui/ActionMenu';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field, inputClass } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { isCancelled, requestConfirm, withConfirm } from '@/features/admin/confirm';
import { usePref, useTerminals } from '@/features/admin/queries';
import { useContainers } from '@/features/hosting/queries';
import { SourceBadge } from '@/features/server/SourceBadge';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { TerminalHandle } from './TerminalView';

const TerminalView = lazy(() => import('./TerminalView'));

const DEFAULT_COMMANDS: QuickCommand[] = [
  { id: 'df', label: 'Schijfruimte', command: 'df -h' },
  { id: 'free', label: 'Geheugen', command: 'free -h' },
  { id: 'docker', label: 'Containers', command: 'docker ps' },
  { id: 'top', label: 'Processen', command: 'htop || top' },
];

/** Extra toetsen op gsm (het schermtoetsenbord heeft ze niet). */
const KEYS: { label: React.ReactNode; aria: string; data?: string; mod?: 'ctrl' | 'alt' }[] = [
  { label: 'Esc', aria: 'Escape', data: '\x1b' },
  { label: 'Tab', aria: 'Tab', data: '\t' },
  { label: 'Ctrl', aria: 'Control', mod: 'ctrl' },
  { label: 'Alt', aria: 'Alt', mod: 'alt' },
  { label: <ArrowUp className="size-4" />, aria: 'Pijl omhoog', data: '\x1b[A' },
  { label: <ArrowDown className="size-4" />, aria: 'Pijl omlaag', data: '\x1b[B' },
  { label: <ArrowLeft className="size-4" />, aria: 'Pijl links', data: '\x1b[D' },
  { label: <ArrowRight className="size-4" />, aria: 'Pijl rechts', data: '\x1b[C' },
  { label: '|', aria: 'Pipe', data: '|' },
  { label: '~', aria: 'Tilde', data: '~' },
  { label: '/', aria: 'Slash', data: '/' },
  { label: '-', aria: 'Streepje', data: '-' },
];

const targetLabel = (t: TerminalTarget) => (t.kind === 'host' ? 'Server' : t.container);

export function TerminalPage() {
  const qc = useQueryClient();
  const sessions = useTerminals();
  const containers = useContainers();
  const commands = usePref('terminal.commands', DEFAULT_COMMANDS);
  const fontSize = usePref('terminal.fontSize', 13);
  const [active, setActive] = useState<string | null>(null);
  const [exited, setExited] = useState<Record<string, string>>({});
  const [reconnect, setReconnect] = useState(0);
  const [mods, setMods] = useState({ ctrl: false, alt: false });
  const [full, setFull] = useState(false);
  const [manage, setManage] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const view = useRef<TerminalHandle>(null);

  const list = sessions.data ?? [];
  const current = list.find((s) => s.id === active) ?? null;

  useEffect(() => {
    if (!sessions.data) return;
    if (!active || !sessions.data.some((s) => s.id === active)) setActive(sessions.data[0]?.id ?? null);
  }, [sessions.data, active]);

  // Esc verlaat volledig scherm niet (dat hoort bij de terminal); gebruik de knop.
  useEffect(() => {
    document.body.style.overflow = full ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [full]);

  const open = async (target: TerminalTarget) => {
    setOpening(true);
    try {
      const rows = 30;
      const session = await withConfirm(() => api.post<TerminalSession>('/api/terminal/sessions', { target, cols: 100, rows }), 'Een terminal openen vraagt een bevestiging.');
      await qc.invalidateQueries({ queryKey: ['terminal', 'sessions'] });
      setActive(session.id);
    } catch (e) {
      if (!isCancelled(e)) toast.error(errorMessage(e));
    } finally {
      setOpening(false);
    }
  };

  const close = async (id: string) => {
    try {
      await api.delete(`/api/terminal/sessions/${id}`);
    } catch {
      /* al gesloten */
    }
    setExited(({ [id]: _, ...rest }) => rest);
    await qc.invalidateQueries({ queryKey: ['terminal', 'sessions'] });
  };

  const onExit = async (id: string, reason: string) => {
    if (reason === 'confirm_required') {
      // Bevestiging verlopen: opnieuw vragen en dan opnieuw verbinden (de sessie loopt nog).
      if (await requestConfirm('Je bevestiging is verlopen. Bevestig opnieuw om verder te werken.')) setReconnect((n) => n + 1);
      else setExited((e) => ({ ...e, [id]: 'Bevestig wie je bent om verder te werken.' }));
      return;
    }
    setExited((e) => ({ ...e, [id]: reason }));
    void qc.invalidateQueries({ queryKey: ['terminal', 'sessions'] });
  };

  const containerItems = (containers.data?.containers ?? []).filter((c) => c.state === 'running');
  const newMenu = (trigger: React.ReactNode) => (
    <ActionMenu
      trigger={trigger}
      actions={[
        { label: 'Server', icon: <Server />, onSelect: () => void open({ kind: 'host' }) },
        ...(containerItems.length ? [null] : []),
        ...containerItems.map((c) => ({ label: c.name, icon: <Box />, onSelect: () => void open({ kind: 'container', container: c.name }) })),
      ]}
    />
  );

  const copy = async () => {
    try {
      toast.success((await view.current?.copy()) ? 'Gekopieerd.' : 'Selecteer eerst tekst in de terminal.');
    } catch {
      toast.error('Kopiëren mag niet in deze browser.');
    }
  };
  const paste = async () => {
    try {
      await view.current?.paste();
    } catch {
      // Via http of zonder toestemming mag een knop het klembord niet lezen: dan plak je in een venster.
      setPasteOpen(true);
    }
  };

  const tool = 'size-8';

  return (
    <>
      <PageHeader title="Terminal" description="Opdrachten op je server of in een container." actions={<SourceBadge />} />
      <Card className={cn('min-h-0 flex-1 overflow-hidden', full && 'fixed inset-0 z-50 rounded-none pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]')}>
        {/* tabs + werkbalk */}
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line px-2 py-1.5 sm:px-3">
          <div role="tablist" aria-label="Terminals" className="flex min-w-0 flex-1 basis-48 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
            {list.map((s) => (
              <div
                key={s.id}
                role="tab"
                aria-selected={s.id === active}
                className={cn(
                  'group flex h-8 shrink-0 items-center gap-1.5 rounded-xl pr-1 pl-2.5 text-[13px] transition-colors',
                  s.id === active ? 'bg-brand text-white' : 'text-muted hover:bg-sunken hover:text-fg',
                )}
              >
                <button onClick={() => setActive(s.id)} className="flex items-center gap-1.5">
                  {s.target.kind === 'host' ? <Server className="size-3.5" /> : <Box className="size-3.5" />}
                  <span className="max-w-32 truncate">{targetLabel(s.target)}</span>
                </button>
                <button onClick={() => void close(s.id)} className="grid size-6 place-items-center rounded-lg opacity-70 hover:bg-white/15 hover:opacity-100" aria-label={`Terminal ${targetLabel(s.target)} sluiten`}>
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
            {list.length < 8 &&
              newMenu(
                <Button size="icon" variant="ghost" className={tool} aria-label="Nieuwe terminal" disabled={opening}>
                  {opening ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}
                </Button>,
              )}
          </div>
          {current && (
            <div className="ml-auto flex shrink-0 items-center gap-0.5">
              <ActionMenu
                trigger={
                  <Button size="sm" variant="ghost" icon={<Zap className="size-3.5" />} aria-label="Snelle commando's">
                    <span className="hidden sm:inline">Snel</span>
                  </Button>
                }
                actions={[
                  ...commands.value.map((c) => ({ label: c.label, icon: <SquareTerminal />, onSelect: () => view.current?.send(`${c.command}\r`) })),
                  null,
                  { label: 'Beheren', icon: <Settings2 />, onSelect: () => setManage(true) },
                ]}
              />
              <Button size="icon" variant="ghost" className={tool} aria-label="Kopiëren" title="Kopiëren" onClick={copy}>
                <Copy className="size-4" />
              </Button>
              <Button size="icon" variant="ghost" className={tool} aria-label="Plakken" title="Plakken" onClick={paste}>
                <ClipboardPaste className="size-4" />
              </Button>
              <Button size="icon" variant="ghost" className={tool} aria-label="Tekst kleiner" disabled={fontSize.value <= 9} onClick={() => fontSize.set(fontSize.value - 1)}>
                <Minus className="size-4" />
              </Button>
              <span className="w-6 text-center text-[12px] text-subtle tabular">{fontSize.value}</span>
              <Button size="icon" variant="ghost" className={tool} aria-label="Tekst groter" disabled={fontSize.value >= 28} onClick={() => fontSize.set(fontSize.value + 1)}>
                <Plus className="size-4" />
              </Button>
              <Button size="icon" variant="ghost" className={tool} aria-label={full ? 'Volledig scherm uit' : 'Volledig scherm'} onClick={() => setFull(!full)}>
                {full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
              </Button>
            </div>
          )}
        </div>

        {/* terminal */}
        <div className="relative min-h-0 flex-1 bg-[#0a0f1e]">
          {current && !exited[current.id] && (
            <Suspense
              fallback={
                <div className="grid h-full place-items-center text-white/60">
                  <LoaderCircle className="size-5 animate-spin" />
                </div>
              }
            >
              <TerminalView
                key={`${current.id}:${reconnect}`}
                ref={view}
                sessionId={current.id}
                fontSize={fontSize.value}
                modifiers={mods}
                onModifierUsed={() => setMods({ ctrl: false, alt: false })}
                onExit={(reason) => void onExit(current.id, reason)}
              />
            </Suspense>
          )}
          {current && exited[current.id] && (
            <div className="grid h-full place-items-center p-6 text-center text-white/80">
              <div>
                <p className="text-[14px]">{exited[current.id]}</p>
                <div className="mt-4 flex justify-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      setExited(({ [current.id]: _, ...rest }) => rest);
                      setReconnect((n) => n + 1);
                    }}
                  >
                    Opnieuw verbinden
                  </Button>
                  <Button size="sm" variant="ghost" className="text-white/80" onClick={() => void close(current.id)}>
                    Sluiten
                  </Button>
                </div>
              </div>
            </div>
          )}
          {!current && (
            <div className="grid h-full place-items-center p-6 text-center">
              <div className="max-w-sm text-white/75">
                <SquareTerminal className="mx-auto mb-3 size-9 text-white/50" />
                {sessions.isError ? (
                  <p className="text-[14px]">{errorMessage(sessions.error)}</p>
                ) : (
                  <>
                    <p className="text-[15px] font-semibold text-white">Nog geen terminal open</p>
                    <p className="mt-1 text-[13px]">
                      Je bevestigt eerst je wachtwoord. Een terminal sluit vanzelf na 30 minuten zonder typen, en blijft open als je de pagina verlaat.
                    </p>
                    <div className="mt-4 flex justify-center">
                      {newMenu(
                        <Button variant="primary" icon={<Plus className="size-4" />} loading={opening}>
                          Terminal openen
                        </Button>,
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* extra toetsen (gsm/tablet) */}
        {current && !exited[current.id] && (
          <div className="flex shrink-0 gap-1 overflow-x-auto border-t border-line bg-surface-solid/60 px-2 py-1.5 [scrollbar-width:none] lg:hidden" aria-label="Extra toetsen">
            {KEYS.map((k) => {
              const on = k.mod ? mods[k.mod] : false;
              return (
                <button
                  key={k.aria}
                  aria-label={k.aria}
                  aria-pressed={k.mod ? on : undefined}
                  // Niet de focus afpakken van de terminal (anders klapt het toetsenbord dicht).
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => (k.mod ? setMods((m) => ({ ...m, [k.mod!]: !m[k.mod!] })) : view.current?.send(k.data!))}
                  className={cn(
                    'grid h-9 min-w-10 shrink-0 place-items-center rounded-xl px-2.5 font-mono text-[13px] transition-colors',
                    on ? 'bg-brand text-white' : 'bg-sunken text-fg active:bg-surface-2',
                  )}
                >
                  {k.label}
                </button>
              );
            })}
          </div>
        )}
      </Card>
      <PasteDialog open={pasteOpen} onClose={() => setPasteOpen(false)} onPaste={(text) => view.current?.pasteText(text)} />
      <QuickCommandsDialog open={manage} onClose={() => setManage(false)} commands={commands.value} onChange={commands.set} />
    </>
  );
}

/** Voor als de browser het klembord niet laat lezen (http-adres, gsm): hier plakken werkt altijd. */
function PasteDialog({ open, onClose, onPaste }: { open: boolean; onClose: () => void; onPaste: (text: string) => void }) {
  const [text, setText] = useState('');
  const close = () => {
    setText('');
    onClose();
  };
  const submit = () => {
    if (!text) return;
    onPaste(text);
    close();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()} title="Plakken in de terminal" description="Je browser laat de knop niet zelf bij je klembord. Plak je tekst hieronder.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex flex-col gap-3"
      >
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              submit();
            }
          }}
          rows={5}
          aria-label="Tekst om te plakken"
          placeholder="Plak hier…"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className={cn(inputClass, 'h-auto resize-y py-2.5 font-mono text-[13px] leading-relaxed')}
        />
        <Button type="submit" variant="primary" disabled={!text}>
          In de terminal zetten
        </Button>
      </form>
    </Dialog>
  );
}

function QuickCommandsDialog({ open, onClose, commands, onChange }: { open: boolean; onClose: () => void; commands: QuickCommand[]; onChange: (c: QuickCommand[]) => void }) {
  const [label, setLabel] = useState('');
  const [command, setCommand] = useState('');

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !command.trim()) return;
    onChange([...commands, { id: crypto.randomUUID().slice(0, 8), label: label.trim(), command: command.trim() }]);
    setLabel('');
    setCommand('');
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="Snelle commando's" description="Eén klik om een commando in de terminal te typen.">
      <div className="flex flex-col gap-4">
        <ul className="max-h-64 divide-y divide-line overflow-y-auto">
          {commands.length === 0 && <li className="py-3 text-[13px] text-subtle">Nog geen commando's.</li>}
          {commands.map((c) => (
            <li key={c.id} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-medium">{c.label}</span>
                <code className="block truncate text-[12px] text-subtle">{c.command}</code>
              </span>
              <Button size="icon" variant="ghost" className="size-8" aria-label={`${c.label} verwijderen`} onClick={() => onChange(commands.filter((x) => x.id !== c.id))}>
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
        <form onSubmit={add} className="grid gap-3 rounded-2xl bg-sunken p-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
          <Field label="Naam" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} placeholder="Logs Caddy" />
          <Field label="Commando" value={command} onChange={(e) => setCommand(e.target.value)} maxLength={2000} placeholder="docker logs -f caddy" spellCheck={false} autoCapitalize="off" />
          <Button type="submit" variant="primary" disabled={!label.trim() || !command.trim() || commands.length >= 40}>
            Toevoegen
          </Button>
        </form>
      </div>
    </Dialog>
  );
}

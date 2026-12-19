import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { TerminalServerMessage } from '@rawendos/shared';
import { toast } from '@/components/ui/Toaster';
import { isMac } from '@/lib/format';

export interface TerminalHandle {
  send: (data: string) => void;
  copy: () => Promise<boolean>;
  /** Plakt het klembord. Geeft een fout als de browser dat niet laat lezen. */
  paste: () => Promise<void>;
  /** Plakt deze tekst (uit het plakvenster). */
  pasteText: (text: string) => void;
  focus: () => void;
}

interface Props {
  sessionId: string;
  fontSize: number;
  /** Sticky Ctrl/Alt van de extra toetsen op gsm: de volgende toets krijgt die erbij. */
  modifiers: { ctrl: boolean; alt: boolean };
  onModifierUsed: () => void;
  onExit: (reason: string) => void;
}

const theme = {
  background: '#0a0f1e',
  foreground: '#e3e8f4',
  cursor: '#8ab4ff',
  cursorAccent: '#0a0f1e',
  selectionBackground: '#3b5bdb66',
  black: '#1b2133',
  red: '#ff6b81',
  green: '#4ade80',
  yellow: '#facc15',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#e3e8f4',
  brightBlack: '#5b6478',
  brightRed: '#ff8fa0',
  brightGreen: '#86efac',
  brightYellow: '#fde047',
  brightBlue: '#93c5fd',
  brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9',
  brightWhite: '#ffffff',
};

/** Eén terminalvenster (xterm) met een live verbinding naar de server. Wordt lui geladen. */
const TerminalView = forwardRef<TerminalHandle, Props>(function TerminalView({ sessionId, fontSize, modifiers, onModifierUsed, onExit }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const latest = useRef({ modifiers, onModifierUsed, onExit });
  latest.current = { modifiers, onModifierUsed, onExit };

  const send = (data: string) => {
    const ws = socket.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'input', data }));
  };

  useImperativeHandle(ref, () => ({
    send: (data) => {
      send(data);
      term.current?.focus();
    },
    copy: async () => {
      const text = term.current?.getSelection();
      if (!text) return false;
      await navigator.clipboard.writeText(text);
      return true;
    },
    paste: async () => {
      const text = await navigator.clipboard.readText();
      if (text) term.current?.paste(text);
      term.current?.focus();
    },
    pasteText: (text) => {
      if (text) term.current?.paste(text);
      term.current?.focus();
    },
    focus: () => term.current?.focus(),
  }));

  useEffect(() => {
    const t = new Terminal({
      fontFamily: "'JetBrains Mono Variable', ui-monospace, Menlo, Consolas, monospace",
      fontSize,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      theme,
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.loadAddon(new WebLinksAddon());
    // Ctrl+V stuurt anders het teken ^V naar de shell in plaats van te plakken. Met `false` blijft
    // xterm eraf en plakt de browser zelf, ook op het lokale http-adres. (Op een Mac is het Cmd+V.)
    t.attachCustomKeyEventHandler((e) => {
      if (isMac() || !e.ctrlKey || e.altKey || e.metaKey) return true;
      const key = e.key.toLowerCase();
      if (key === 'v') return false;
      // Ctrl+C kopieert als er tekst geselecteerd is; anders stopt het gewoon het commando.
      if (key === 'c' && (e.shiftKey || t.hasSelection())) {
        if (e.type === 'keydown') {
          e.preventDefault();
          const text = t.getSelection();
          if (text) {
            void navigator.clipboard.writeText(text).then(
              () => {
                t.clearSelection();
                t.focus();
              },
              () => toast.error('Kopiëren mag niet in deze browser.'),
            );
          }
        }
        return false;
      }
      return true;
    });
    t.open(host.current!);
    term.current = t;
    fit.current = f;
    try {
      f.fit();
    } catch {
      /* nog niet zichtbaar */
    }

    const resize = () => {
      try {
        f.fit();
      } catch {
        return;
      }
      if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: 'resize', cols: t.cols, rows: t.rows }));
    };
    const ro = new ResizeObserver(() => resize());
    ro.observe(host.current!);

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/terminal/sessions/${sessionId}/ws`);
    socket.current = ws;
    let exited = false;
    ws.onopen = () => {
      resize();
      t.focus();
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(String(e.data)) as TerminalServerMessage;
      if (msg.type === 'output') t.write(msg.data);
      else {
        exited = true;
        latest.current.onExit(msg.reason);
      }
    };
    ws.onclose = () => {
      if (!exited) latest.current.onExit('De verbinding met de server viel weg.');
    };

    const input = t.onData((data) => {
      const { ctrl, alt } = latest.current.modifiers;
      let out = data;
      if (ctrl && data.length === 1) {
        const c = data.toLowerCase().charCodeAt(0);
        if (c >= 97 && c <= 122) out = String.fromCharCode(c - 96);
        else if (data === '[') out = '\x1b';
        else if (data === '\\') out = '\x1c';
      }
      if (alt && data.length === 1) out = `\x1b${out}`;
      if (ctrl || alt) latest.current.onModifierUsed();
      send(out);
    });

    return () => {
      exited = true;
      input.dispose();
      ro.disconnect();
      ws.close();
      t.dispose();
      term.current = null;
    };
    // Een andere sessie = een nieuw venster; lettergrootte wordt hieronder apart aangepast.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  useEffect(() => {
    const t = term.current;
    if (!t) return;
    t.options.fontSize = fontSize;
    try {
      fit.current?.fit();
    } catch {
      /* niet zichtbaar */
    }
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: 'resize', cols: t.cols, rows: t.rows }));
  }, [fontSize]);

  return <div ref={host} className="h-full min-h-0 w-full overflow-hidden px-2 pt-2 [&_.xterm-viewport]:!bg-transparent" />;
});

export default TerminalView;

import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir, hostname } from 'node:os';
import type { Writable } from 'node:stream';
import type { TerminalSession, TerminalTarget } from '@rawendos/shared';
import { HostingError } from '../hosting/files';

/**
 * Een echte terminal (pty) zonder native Node-module: een klein Python-script maakt de pty,
 * start de shell en geeft de schermgrootte door via een aparte pijp (fd 3).
 * Python 3 staat standaard op Ubuntu/Debian.
 */
const PTY_HELPER = String.raw`
import os, pty, sys, select, fcntl, termios, struct, signal
argv = sys.argv[1:]
pid, fd = pty.fork()
if pid == 0:
    os.environ['TERM'] = 'xterm-256color'
    try:
        os.execvp(argv[0], argv)
    finally:
        os._exit(127)
def size(rows, cols):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
size(int(os.environ.get('PTY_ROWS', '30')), int(os.environ.get('PTY_COLS', '100')))
def write_all(target, data):
    while data:
        n = os.write(target, data)
        data = data[n:]
# Nooit wachten tot de shell invoer aanneemt: bij een grote plakactie wacht die op zijn beurt
# tot wij zijn uitvoer lezen, en dan staat alles vast. Wat nog niet past, blijft in todo.
os.set_blocking(fd, False)
TODO_LIMIT = 65536
watch = [fd, 3]
buf = b''
todo = b''
while True:
    try:
        ready, writable, _ = select.select(watch + ([0] if len(todo) < TODO_LIMIT else []), [fd] if todo else [], [])
    except InterruptedError:
        continue
    if fd in writable:
        try:
            todo = todo[os.write(fd, todo):]
        except BlockingIOError:
            pass
        except OSError:
            break
    if fd in ready:
        try:
            data = os.read(fd, 65536)
        except BlockingIOError:
            continue
        except OSError:
            break
        if not data:
            break
        write_all(1, data)
    if 0 in ready:
        data = os.read(0, 65536)
        if not data:
            break
        todo += data
    if 3 in ready:
        data = os.read(3, 4096)
        if not data:
            watch.remove(3)
            continue
        buf += data
        while b'\n' in buf:
            line, buf = buf.split(b'\n', 1)
            try:
                rows, cols = map(int, line.split())
                size(rows, cols)
                os.kill(pid, signal.SIGWINCH)
            except Exception:
                pass
try:
    os.kill(pid, signal.SIGHUP)
except Exception:
    pass
`;

const IDLE_LIMIT = 30 * 60_000;
const BUFFER_LIMIT = 256 * 1024;

type Listener = (message: { type: 'output'; data: string } | { type: 'exit'; reason: string }) => void;

interface Backend {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  onData(cb: (data: string) => void): void;
  onExit(cb: (code: number | null) => void): void;
}

class PtyBackend implements Backend {
  private child: ChildProcess;
  constructor(command: string[], cols: number, rows: number, cwd: string) {
    this.child = spawn('python3', ['-c', PTY_HELPER, ...command], {
      cwd,
      env: { ...process.env, PTY_COLS: String(cols), PTY_ROWS: String(rows), TERM: 'xterm-256color' },
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    });
    this.child.stderr?.on('data', () => {});
  }
  write(data: string) {
    this.child.stdin?.write(data);
  }
  resize(cols: number, rows: number) {
    (this.child.stdio[3] as Writable | null)?.write(`${rows} ${cols}\n`);
  }
  kill() {
    this.child.kill('SIGHUP');
    setTimeout(() => this.child.kill('SIGKILL'), 2000).unref();
  }
  onData(cb: (data: string) => void) {
    this.child.stdout?.setEncoding('utf8');
    this.child.stdout?.on('data', cb);
  }
  onExit(cb: (code: number | null) => void) {
    this.child.on('exit', cb);
    this.child.on('error', () => cb(null));
  }
}

/** DEMO: een nagebootste shell. Er wordt niets echt uitgevoerd. */
export class DemoShell implements Backend {
  private line = '';
  private dataCb: (d: string) => void = () => {};
  private exitCb: (c: number | null) => void = () => {};
  private cwd = '~';
  constructor(private readonly target: TerminalTarget) {
    setTimeout(() => {
      this.out('\x1b[33mDEMO-terminal: nagebootst, er wordt niets echt uitgevoerd.\x1b[0m\r\nTyp \x1b[1mhelp\x1b[0m voor wat je kan proberen.\r\n\r\n');
      this.prompt();
    }, 50);
  }
  private out(s: string) {
    this.dataCb(s);
  }
  private prompt() {
    const host = this.target.kind === 'container' ? this.target.container : 'thuisserver';
    this.out(`\x1b[1;34mdemo@${host}\x1b[0m:\x1b[1;36m${this.cwd}\x1b[0m$ `);
  }
  write(data: string) {
    for (const ch of data) {
      if (ch === '\r') {
        this.out('\r\n');
        this.run(this.line.trim());
        this.line = '';
      } else if (ch === '\x7f' || ch === '\b') {
        if (this.line) {
          this.line = this.line.slice(0, -1);
          this.out('\b \b');
        }
      } else if (ch === '\x03') {
        this.out('^C\r\n');
        this.line = '';
        this.prompt();
      } else if (ch === '\x0c') {
        this.out('\x1b[2J\x1b[H');
        this.prompt();
      } else if (ch >= ' ') {
        this.line += ch;
        this.out(ch);
      }
    }
  }
  private run(cmd: string) {
    const [name, ...args] = cmd.split(/\s+/);
    const reply: Record<string, () => string> = {
      help: () => 'Probeer: ls, pwd, cd, whoami, date, uptime, uname -a, echo, clear, exit',
      ls: () => 'sites  backups  docker-compose.yml  notities.txt',
      pwd: () => (this.cwd === '~' ? '/home/demo' : `/home/demo/${this.cwd.replace('~/', '')}`),
      whoami: () => 'demo',
      date: () => new Date().toString(),
      uptime: () => ' up 6 days,  3:12,  1 user,  load average: 0.21, 0.18, 0.15',
      uname: () => 'Linux thuisserver 6.8.0-demo x86_64 GNU/Linux',
      echo: () => args.join(' '),
      hostname: () => hostname(),
    };
    if (!name) return this.prompt();
    if (name === 'exit') return this.exitCb(0);
    if (name === 'clear') {
      this.out('\x1b[2J\x1b[H');
      return this.prompt();
    }
    if (name === 'cd') this.cwd = !args[0] || args[0] === '~' ? '~' : `~/${args[0].replace(/^~\/?/, '')}`;
    else this.out(`${reply[name]?.() ?? `${name}: commando niet gevonden (demo)`}\r\n`);
    this.prompt();
  }
  resize() {}
  kill() {
    this.exitCb(0);
  }
  onData(cb: (d: string) => void) {
    this.dataCb = cb;
  }
  onExit(cb: (c: number | null) => void) {
    this.exitCb = cb;
  }
}

interface Session {
  info: TerminalSession;
  backend: Backend;
  buffer: string;
  listeners: Set<Listener>;
  idleTimer: NodeJS.Timeout;
  closed: boolean;
}

/**
 * Terminalsessies. Een sessie blijft leven als het venster even weg is (bv. gsm in je zak)
 * en sluit vanzelf na 30 minuten zonder invoer. Bij opnieuw verbinden komt het laatste scherm terug.
 */
export class TerminalManager {
  private sessions = new Map<string, Session>();

  constructor(
    private readonly mode: 'linux' | 'demo',
    private readonly cwd = homedir(),
    private readonly idleLimit = IDLE_LIMIT,
  ) {}

  list(): TerminalSession[] {
    return [...this.sessions.values()].map((s) => s.info);
  }

  create(target: TerminalTarget, cols = 100, rows = 30): TerminalSession {
    if (this.sessions.size >= 8) throw new HostingError('Er zijn al 8 terminals open. Sluit er eerst één.', 409, 'too_many');
    cols = clampSize(cols, 20, 400);
    rows = clampSize(rows, 5, 200);
    let backend: Backend;
    if (this.mode === 'demo') backend = new DemoShell(target);
    else if (target.kind === 'host') backend = new PtyBackend([process.env.SHELL || '/bin/bash', '-l'], cols, rows, this.cwd);
    else {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(target.container)) throw new HostingError('Ongeldige containernaam.', 400, 'bad_name');
      backend = new PtyBackend(
        ['docker', 'exec', '-it', '-e', 'TERM=xterm-256color', target.container, 'sh', '-c', 'if command -v bash >/dev/null 2>&1; then exec bash; else exec sh; fi'],
        cols,
        rows,
        this.cwd,
      );
    }

    const now = Date.now();
    const id = randomUUID();
    const info: TerminalSession = {
      id,
      title: target.kind === 'host' ? 'Server' : target.container,
      target,
      source: this.mode,
      createdAt: now,
      lastInputAt: now,
      idleLimit: this.idleLimit,
    };
    const session: Session = { info, backend, buffer: '', listeners: new Set(), idleTimer: setTimeout(() => {}, 0), closed: false };
    this.sessions.set(id, session);
    this.armIdle(session);

    backend.onData((data) => {
      session.buffer = (session.buffer + data).slice(-BUFFER_LIMIT);
      for (const l of session.listeners) l({ type: 'output', data });
    });
    backend.onExit(() => this.close(id, 'De terminal is afgesloten.'));
    return info;
  }

  private armIdle(session: Session) {
    clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => this.close(session.info.id, 'Na 30 minuten zonder invoer automatisch gesloten.'), this.idleLimit);
    session.idleTimer.unref();
  }

  private get(id: string) {
    const s = this.sessions.get(id);
    if (!s) throw new HostingError('Deze terminal bestaat niet meer.', 404, 'not_found');
    return s;
  }

  /** Verbinden: eerst het laatste scherm, daarna live. Geeft functies voor invoer en loskoppelen. */
  attach(id: string, listener: Listener) {
    const s = this.get(id);
    if (s.buffer) listener({ type: 'output', data: s.buffer });
    s.listeners.add(listener);
    return {
      input: (data: string) => {
        s.info.lastInputAt = Date.now();
        this.armIdle(s);
        s.backend.write(data);
      },
      resize: (cols: number, rows: number) => s.backend.resize(clampSize(cols, 20, 400), clampSize(rows, 5, 200)),
      detach: () => s.listeners.delete(listener),
    };
  }

  close(id: string, reason = 'Terminal gesloten.') {
    const s = this.sessions.get(id);
    if (!s || s.closed) return;
    s.closed = true;
    clearTimeout(s.idleTimer);
    this.sessions.delete(id);
    for (const l of s.listeners) l({ type: 'exit', reason });
    s.listeners.clear();
    s.backend.kill();
  }

  closeAll() {
    for (const id of [...this.sessions.keys()]) this.close(id, 'De agent stopt.');
  }
}

const clampSize = (v: number, min: number, max: number) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : min);

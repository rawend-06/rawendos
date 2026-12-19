import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { defaultPrintOptions, type KnownPrinter, type PrinterSetup, type PrinterStatus, type PrinterTest, type PrintOptions, type SpoolJob } from '@rawendos/shared';
import { exists, HostingError } from '../hosting/files';
import { hostOfUri, lpArgs, paperState, parseActiveJobs, parseAttributes, parseCompleted, parseOptions, parseQueues, parseQueueState, parseReasons, parseRequestId, parseSupplies } from './parse';
import { addPrinter, invalidAttribute } from './ipp-filter';
import { testPage } from './pdf';
import { PrintFiles, type PrinterProvider } from './provider';
import { NetworkScanner } from './scanner';
import { ScanDesk } from './scans';

const run = promisify(execFile);
const env = { ...process.env, LANG: 'C', LC_ALL: 'C' };
const QUEUE = 'RawendOS';
const SPOOL_ID = /^[A-Za-z0-9_.-]{1,100}-\d{1,9}$/;

type ExecError = Error & { code?: string | number; stderr?: string };
const missing = (e: unknown) => (e as ExecError).code === 'ENOENT';
const explain = (e: unknown, fallback: string) => (e as ExecError).stderr?.trim().split('\n').pop()?.replace(/^\w+: /, '') || fallback;

/** Vreemde documenten: geen macro's en geen koppelingen naar andere bestanden of adressen volgen. */
const common = (path: string, name: string, value: string) => `<item oor:path="/org.openoffice.Office.Common/${path}"><prop oor:name="${name}" oor:op="fuse"><value>${value}</value></prop></item>`;
const OFFICE_PROFILE = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
${common('Security/Scripting', 'MacroSecurityLevel', '3')}
${common('Security/Scripting', 'DisableMacrosExecution', 'true')}
${common('Security/Scripting', 'DisableActiveContent', 'true')}
${common('Security/Scripting', 'BlockUntrustedRefererLinks', 'true')}
</oor:items>
`;

/** Is er iets dat luistert op deze poort? */
const reachable = (host: string, port: number, timeout = 2500) =>
  new Promise<boolean>((done) => {
    const s = connect({ host, port, timeout });
    const end = (ok: boolean) => {
      s.destroy();
      done(ok);
    };
    s.once('connect', () => end(true));
    s.once('timeout', () => end(false));
    s.once('error', () => end(false));
  });

/** De printer via CUPS: lp, lpstat, lpadmin en ipptool. Alles als losse argumenten, nooit via een shell. */
export class LinuxPrinter implements PrinterProvider {
  readonly files: PrintFiles;
  readonly scans: ScanDesk;
  private readonly configFile: string;
  private converting: Promise<unknown> = Promise.resolve();
  private cache: { at: number; value: Promise<PrinterStatus> } | null = null;
  private trayOption = 'InputSlot';

  constructor(dataDir: string) {
    this.configFile = join(dataDir, 'printer.json');
    const scanner = new NetworkScanner();
    this.scans = new ScanDesk(join(dataDir, 'scan'), {
      info: async () => {
        const none = { available: false, model: null, feeder: false, feederLoaded: false, resolutions: [], color: false };
        try {
          const { model, feeder, feederLoaded, resolutions, color } = await scanner.caps(await this.address());
          return { available: true, reason: null, model, feeder, feederLoaded, resolutions, color };
        } catch (e) {
          return { ...none, reason: e instanceof HostingError ? e.message : 'De scanner antwoordt niet.' };
        }
      },
      scan: async (options, onPage, signal) => scanner.scan(await this.address(), options, onPage, signal),
    });
    this.files = new PrintFiles(
      join(dataDir, 'print'),
      (dir, file) => {
        // LibreOffice kan maar één ding tegelijk.
        const next = this.converting.catch(() => {}).then(() => this.convert(dir, file));
        this.converting = next;
        return next;
      },
      async (path) => Number(/^Pages:\s+(\d+)/m.exec((await run('pdfinfo', [path], { env, timeout: 15_000 })).stdout)?.[1]) || null,
    );
  }

  private async convert(dir: string, file: string) {
    const profile = await mkdtemp(join(tmpdir(), 'rawendos-office-'));
    try {
      await mkdir(join(profile, 'user'));
      await writeFile(join(profile, 'user', 'registrymodifications.xcu'), OFFICE_PROFILE);
      await run('soffice', [`-env:UserInstallation=${pathToFileURL(profile)}`, '--headless', '--norestore', '--nolockcheck', '--convert-to', 'pdf', '--outdir', dir, join(dir, file)], { env: { ...env, LC_ALL: 'C.UTF-8' }, timeout: 120_000 });
    } catch (e) {
      if (missing(e)) throw new HostingError('Om Word, Excel, PowerPoint of tekst af te drukken is LibreOffice nodig op de server: sudo apt install libreoffice-nogui', 501, 'no_office');
      throw new HostingError('Dit bestand kon niet omgezet worden naar pdf.', 422, 'convert_failed');
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
    const out = file.replace(/\.[^.]+$/, '.pdf');
    if (!(await exists(join(dir, out)))) throw new HostingError('Dit bestand kon niet omgezet worden naar pdf.', 422, 'convert_failed');
    return out;
  }

  // ---------------------------------------------------------------- instellen

  async known(): Promise<KnownPrinter[]> {
    try {
      const [devices, def] = await Promise.all([run('lpstat', ['-v'], { env, timeout: 10_000 }), run('lpstat', ['-d'], { env, timeout: 10_000 }).catch(() => ({ stdout: '' }))]);
      return parseQueues(devices.stdout, def.stdout);
    } catch (e) {
      if (missing(e)) throw new HostingError('De printerdienst CUPS staat niet op de server. Installeer hem met: sudo apt install cups cups-ipp-utils poppler-utils', 501, 'no_cups');
      // "No destinations added" is gewoon een lege lijst.
      if (/no destinations/i.test((e as ExecError).stderr ?? '')) return [];
      throw new HostingError('De printerdienst op de server antwoordt niet.', 503, 'cups_down');
    }
  }

  /** De gekozen printer, of anders de standaardprinter van CUPS. */
  private async current(): Promise<KnownPrinter | null> {
    const list = await this.known();
    const chosen = await readFile(this.configFile, 'utf8').then((t) => (JSON.parse(t) as { queue?: string }).queue).catch(() => null);
    return list.find((p) => p.queue === chosen) ?? list.find((p) => p.isDefault) ?? (list.length === 1 ? list[0]! : null);
  }

  private async require() {
    const p = await this.current();
    if (!p) throw new HostingError('Er is nog geen printer ingesteld.', 409, 'no_printer');
    return p;
  }

  /** Het netwerkadres van de gekozen printer; de scanner zit in hetzelfde toestel. */
  private async address() {
    const host = hostOfUri((await this.require()).uri);
    if (!host) throw new HostingError('Scannen kan enkel met een printer die met een IP-adres ingesteld is.', 409, 'no_scanner');
    if (!(await reachable(host, 9400))) {
      throw (await reachable(host, 80)) || (await reachable(host, 631))
        ? new HostingError('Deze printer kan niet scannen via RawendOS. Dat werkt met Xerox- en Samsung-toestellen met een scanner.', 409, 'no_scanner')
        : new HostingError('De printer antwoordt niet. Staat hij aan?', 503, 'scanner_offline');
    }
    return host;
  }

  async test(host: string): Promise<PrinterTest> {
    if (await reachable(host, 631)) return { reachable: true, message: 'De printer antwoordt. Je kan hem toevoegen.' };
    if (await reachable(host, 9100)) return { reachable: false, message: 'Er antwoordt een printer, maar zonder AirPrint/IPP. Zet dat aan op de webpagina van de printer, of voeg hem zelf toe in CUPS.' };
    return { reachable: false, message: 'Op dit adres antwoordt geen printer. Staat hij aan, en klopt het adres?' };
  }

  async setup(input: PrinterSetup): Promise<PrinterStatus> {
    let queue: string;
    if ('queue' in input) {
      if (!(await this.known()).some((p) => p.queue === input.queue)) throw new HostingError('Deze printer bestaat niet (meer) in CUPS.', 404, 'not_found');
      queue = input.queue;
    } else {
      const t = await this.test(input.host);
      if (!t.reachable) throw new HostingError(t.message, 409, 'unreachable');
      queue = QUEUE;
      try {
        // Rechtstreeks naar poort 9100 werkt bij oudere printers het best; de toner leest CUPS dan zelf uit.
        const raw = (await reachable(input.host, 9100)) ? `socket://${input.host}:9100` : null;
        await addPrinter((args) => run('lpadmin', args, { env, timeout: 60_000 }), QUEUE, input.host, { raw });
      } catch (e) {
        if (/forbidden|not authorized|password/i.test((e as ExecError).stderr ?? '')) throw new HostingError('De agent mag geen printers toevoegen. Voer op de server uit: sudo usermod -aG lpadmin rawendos (en herstart de agent).', 403, 'not_allowed');
        if (invalidAttribute(e)) throw new HostingError(`De printer stuurt gegevens die de printerdienst niet aanvaardt (${invalidAttribute(e)}). Een update van de printersoftware kan helpen.`, 502, 'bad_printer_data');
        if (/create PPD|does not support/i.test((e as ExecError).stderr ?? '')) throw new HostingError('Deze printer kent geen AirPrint, PostScript of PCL. Hij heeft een eigen stuurprogramma nodig: voeg hem toe in CUPS en kies hem daarna hier.', 409, 'no_driver');
        throw new HostingError(`Toevoegen mislukte: ${explain(e, 'onbekende fout')}`, 502, 'setup_failed');
      }
    }
    await mkdir(dirname(this.configFile), { recursive: true });
    await writeFile(this.configFile, JSON.stringify({ queue }));
    this.cache = null;
    return this.status();
  }

  // ---------------------------------------------------------------- status

  status(): Promise<PrinterStatus> {
    if (this.cache && Date.now() - this.cache.at < 5000) return this.cache.value;
    const value = this.readStatus();
    this.cache = { at: Date.now(), value };
    value.catch(() => (this.cache = null));
    return value;
  }

  private async readStatus(): Promise<PrinterStatus> {
    const empty: PrinterStatus = { source: 'linux', available: true, reason: null, configured: false, queue: null, model: null, host: null, state: 'unknown', alerts: [], supplies: [], paper: 'unknown', pageCount: null, options: { papers: [], trays: [], duplex: false, color: false } };
    let printer: KnownPrinter | null;
    try {
      printer = await this.current();
    } catch (e) {
      return { ...empty, available: false, reason: (e as Error).message };
    }
    if (!printer) return empty;

    const host = hostOfUri(printer.uri);
    const attributes = (uri: string) =>
      run('ipptool', ['-T', '5', '-tv', uri, 'get-printer-attributes.test'], { env, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }).then(
        (r) => parseAttributes(r.stdout),
        (e: ExecError & { stdout?: string }) => parseAttributes(e.stdout ?? ''),
      );
    const [queueText, optionText, local, direct, online] = await Promise.all([
      run('lpstat', ['-p', printer.queue], { env, timeout: 8000 }).then((r) => r.stdout, () => ''),
      run('lpoptions', ['-p', printer.queue, '-l'], { env, timeout: 8000 }).then((r) => r.stdout, () => ''),
      attributes(`ipp://localhost/printers/${printer.queue}`),
      // De printer zelf weet het best hoeveel toner er nog is; CUPS ververst dat pas bij het afdrukken.
      host ? attributes(`ipp://${host}/ipp/print`) : Promise.resolve(new Map<string, string>()),
      host ? Promise.all([reachable(host, 631), reachable(host, 9100)]).then((r) => r.some(Boolean)) : Promise.resolve(true),
    ]);
    this.trayOption = /^media-source/m.test(optionText) && !/^InputSlot/m.test(optionText) ? 'media-source' : 'InputSlot';

    const queue = parseQueueState(queueText);
    const info = direct.size ? direct : local;
    const reasons = [info.get('printer-state-reasons'), local.get('printer-state-reasons')].filter(Boolean).join(',');
    const alerts = online ? parseReasons(reasons) : [{ level: 'error' as const, text: 'De printer antwoordt niet. Staat hij aan?' }];
    if (queue.state === 'stopped' && online) alerts.push({ level: 'error', text: 'De wachtrij staat stil. Herstart de printerdienst.' });
    const supplies = parseSupplies(info);
    const count = Number(info.get('printer-impressions-completed'));
    return {
      ...empty,
      configured: true,
      queue: printer.queue,
      model: info.get('printer-make-and-model') ?? local.get('printer-make-and-model') ?? printer.queue,
      host,
      state: !online ? 'offline' : queue.state,
      alerts,
      supplies: supplies.length ? supplies : parseSupplies(local),
      paper: online ? paperState(info.get('printer-state-reasons')) : 'unknown',
      pageCount: info.has('printer-impressions-completed') && Number.isFinite(count) ? count : null,
      options: parseOptions(optionText),
    };
  }

  // ---------------------------------------------------------------- afdrukken

  private async lp(path: string, title: string, options: PrintOptions) {
    const { queue } = await this.require();
    try {
      const { stdout } = await run('lp', lpArgs(queue, path, title, options, this.trayOption), { env, timeout: 60_000 });
      const spoolId = parseRequestId(stdout);
      if (!spoolId) throw new Error('geen nummer');
      return { spoolId };
    } catch (e) {
      throw new HostingError(`Afdrukken mislukte: ${explain(e, 'de printerdienst gaf een fout')}`, 502, 'print_failed');
    }
  }

  async print(fileId: string, title: string, options: PrintOptions) {
    return this.lp(await this.files.path(fileId), title, options);
  }

  async printTestPage() {
    const { queue } = await this.require();
    const dir = await mkdtemp(join(tmpdir(), 'rawendos-test-'));
    try {
      await writeFile(join(dir, 'test.pdf'), testPage(queue));
      // lp leest het bestand volledig in voor het stopt, dus daarna mag het weg.
      return await this.lp(join(dir, 'test.pdf'), 'Testpagina', defaultPrintOptions);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async jobs(ids: string[]): Promise<SpoolJob[]> {
    const valid = ids.filter((id) => SPOOL_ID.test(id));
    if (!valid.length) return [];
    const read = (args: string[]) => run('lpstat', args, { env, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }).then((r) => r.stdout);
    const [active, completed, printers] = await Promise.all([read(['-o']), read(['-l', '-W', 'completed', '-o']).catch(() => ''), read(['-p']).catch(() => '')]);
    const waiting = new Set(parseActiveJobs(active));
    const finished = parseCompleted(completed);
    const now = [...printers.matchAll(/now printing (\S+?)\.(?:\s|$)/g)].map((m) => m[1]);
    // Staat hij nergens meer, dan heeft CUPS hem al opgeruimd: afgewerkt.
    return valid.map((spoolId) => ({ spoolId, state: waiting.has(spoolId) ? (now.includes(spoolId) ? 'printing' : 'queued') : (finished.get(spoolId) ?? 'done') }));
  }

  async cancel(spoolId: string) {
    if (!SPOOL_ID.test(spoolId)) throw new HostingError('Onbekende opdracht.', 400, 'bad_id');
    await run('cancel', [spoolId], { env, timeout: 15_000 }).catch((e) => {
      throw new HostingError(`Annuleren mislukte: ${explain(e, 'de opdracht is misschien al klaar')}`, 409, 'cancel_failed');
    });
  }

  async restart() {
    this.cache = null;
    try {
      await run('sudo', ['-n', '/usr/bin/systemctl', 'restart', 'cups'], { env, timeout: 60_000 });
    } catch (e) {
      throw new HostingError(/password|sudo/i.test((e as ExecError).stderr ?? '') ? 'De agent mag de printerdienst niet herstarten. Zie apps/agent/.env.example voor de regel die je moet toevoegen.' : `Herstarten mislukte: ${explain(e, 'onbekende fout')}`, 502, 'restart_failed');
    }
    const printer = await this.current().catch(() => null);
    if (printer) await run('cupsenable', [printer.queue], { env, timeout: 15_000 }).catch(() => {});
  }
}

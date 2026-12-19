import { copyFile, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, posix, relative, sep } from 'node:path';
import type { RouteInput } from '@rawendos/shared';
import type { HostingConfig } from './config';
import { HostingError } from './files';
import type { Log } from './jobs';
import type { Mount, Runtime } from './runtime';

const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Eenvoudige pagina zonder aanhalingstekens, zodat ze veilig in een Caddy-tekst past. */
const page = (title: string, text: string) =>
  `<!doctype html><html lang=nl><meta charset=utf-8><meta name=viewport content=width=device-width><title>${title}</title>` +
  `<body style=margin:0;display:grid;place-items:center;min-height:100vh;font-family:system-ui;background:#0b1640;color:#eef3ff>` +
  `<div style=text-align:center><h1 style=font-weight:600>${title}</h1><p style=opacity:.75>${text}</p></div></body></html>`;

/**
 * Maakt de Caddy-instelling voor één site. Alles wat erin komt is gecontroleerd:
 * het domein, het pad (binnen de sitesmap) en de poort. Niets van buiten komt er letterlijk in.
 */
export function renderSite(input: RouteInput, root: string | null, config: HostingConfig, caddyRoot = root && toCaddyPath(root, config)) {
  if (!DOMAIN.test(input.domain)) throw new HostingError('Ongeldig domein.', 400, 'bad_domain');
  const lines = [`${input.domain} {`, '\tencode zstd gzip'];

  if (input.mode === 'maintenance') {
    lines.push('\theader Content-Type "text/html; charset=utf-8"', `\trespond "${page('Even onderhoud', 'Deze site is zo terug.')}" 503`);
  } else if (input.mode === 'offline') {
    lines.push('\theader Content-Type "text/html; charset=utf-8"', `\trespond "${page('Offline', 'Deze site staat uit.')}" 503`);
  } else if (input.kind === 'compose') {
    if (!input.port) throw new HostingError('Vul de poort van de Docker-app in om een domein te koppelen.', 400, 'port_required');
    lines.push(`\treverse_proxy ${config.upstreamHost}:${input.port}`);
  } else {
    if (!caddyRoot) {
      // Nog niet gebouwd of leeg: het domein werkt al, met een nette tijdelijke pagina.
      lines.push('\theader Content-Type "text/html; charset=utf-8"', `\trespond "${page('Bijna klaar', 'Deze site wordt nog klaargezet.')}" 503`, '}', '');
      return lines.join('\n');
    }
    if (/["\s{}]/.test(caddyRoot)) throw new HostingError('Het pad van de site bevat tekens die Caddy niet aankan (spaties of aanhalingstekens).', 400, 'bad_path');
    lines.push(`\troot * ${caddyRoot}`);
    if (input.kind === 'build') lines.push('\ttry_files {path} /index.html');
    // Geheimen en broncode horen nooit op internet, ook niet als ze in de map van de site staan.
    lines.push('\tfile_server {', '\t\thide .env .env.* .git docker-compose.yml docker-compose.yaml compose.yml compose.yaml', '\t}');
  }
  lines.push('}', '');
  return lines.join('\n');
}

/** RawendOS zelf op zijn eigen domein. Geen compressie: die zou de live-gegevens ophouden. */
export function renderPanel(domain: string, port: number, config: HostingConfig) {
  if (!DOMAIN.test(domain)) throw new HostingError('Ongeldig domein.', 400, 'bad_domain');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new HostingError('Ongeldige poort.', 400, 'bad_port');
  return [`${domain} {`, `\treverse_proxy ${config.upstreamHost}:${port} {`, '\t\tflush_interval -1', '\t}', '}', ''].join('\n');
}

const BEGIN = '# >>> RawendOS (automatisch, niet zelf aanpassen)';
const END = '# <<< RawendOS';

/** Zet onze sites in een gemarkeerd blok onderaan de Caddyfile; de rest blijft letterlijk staan. */
export function replaceBlock(caddyfile: string, content: string) {
  const start = caddyfile.indexOf(BEGIN);
  const end = caddyfile.indexOf(END, start);
  if (start >= 0 && end < 0) throw new HostingError(`In je Caddyfile staat "${BEGIN}" zonder "${END}". Herstel dat eerst.`, 409, 'caddy_block');
  const before = start < 0 ? caddyfile : caddyfile.slice(0, start);
  const after = start < 0 ? '' : caddyfile.slice(end + END.length).replace(/^\n+/, '');
  const block = content.trim() ? `${BEGIN}\n${content.trim()}\n${END}\n` : '';
  return [before.trimEnd(), block, after].filter(Boolean).join('\n\n').trimEnd() + '\n';
}

/** Alles buiten ons eigen blok. */
const withoutBlock = (text: string) => {
  const start = text.indexOf(BEGIN);
  const end = text.indexOf(END, start);
  return start < 0 || end < 0 ? text : text.slice(0, start) + text.slice(end + END.length);
};

/** De sites die je zelf in de Caddyfile zette: hun domeinen en hun instellingen. */
export function ownSites(caddyfile: string): { domains: string[]; body: string }[] {
  const lines = withoutBlock(caddyfile)
    .split(/\r?\n/)
    .map((l) => l.replace(/(^|\s)#.*$/, '').trim())
    .filter(Boolean);
  const domains = (header: string) =>
    header
      .split(/[\s,]+/)
      .map((a) => a.toLowerCase().replace(/^https?:\/\//, '').replace(/[:/].*$/, ''))
      .filter((a) => DOMAIN.test(a));
  // Een Caddyfile met één site mag zonder accolades.
  if (lines[0] && !lines.some((l) => l.endsWith('{'))) return [{ domains: domains(lines[0]), body: lines.slice(1).join('\n') }];

  const out: { domains: string[]; body: string }[] = [];
  let depth = 0;
  let header = '';
  let body: string[] = [];
  for (const line of lines) {
    if (depth === 0) {
      header += ` ${line.replace(/\{$/, '')}`;
      if (line.endsWith('{')) depth = 1;
      continue;
    }
    if (line === '}') depth--;
    else if (line.endsWith('{')) depth++;
    if (depth > 0) body.push(line);
    else {
      out.push({ domains: domains(header), body: body.join('\n') });
      header = '';
      body = [];
    }
  }
  return out.filter((s) => s.domains.length);
}

/** Het pad in de Caddy-container van een map op de server, of null als Caddy die map niet ziet. */
export function mountedPath(path: string, mounts: Mount[]): string | null {
  const under = (m: Mount) => {
    const rel = relative(m.source, path);
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  };
  const best = mounts.filter(under).sort((a, b) => b.source.length - a.source.length)[0];
  return best ? posix.join(best.target, ...relative(best.source, path).split(sep)) : null;
}

/** Het pad zoals de Caddy-container het ziet (als de sitesmap daar elders gekoppeld is). */
function toCaddyPath(root: string, config: HostingConfig) {
  const rel = relative(config.sitesDir, root);
  if (rel.startsWith('..')) return root.split(sep).join('/');
  return [config.caddySitesRoot.replace(/\/+$/, ''), ...rel.split(sep)].filter(Boolean).join('/');
}

export class CaddySites {
  constructor(
    private readonly config: HostingConfig,
    private readonly runtime: Runtime,
  ) {}

  /**
   * Is enkel de Caddyfile zelf gekoppeld aan de container (geen map), dan ziet Caddy onze losse
   * bestanden niet. Dan komen ze samen in een blok in de Caddyfile.
   */
  private async sync() {
    const target = this.config.caddyInline;
    if (!target) return;
    const names = (await readdir(this.config.caddyDir)).filter((n) => n.endsWith('.caddy')).sort();
    const content = (await Promise.all(names.map((n) => readFile(join(this.config.caddyDir, n), 'utf8')))).join('\n');
    const old = await readFile(target, 'utf8');
    const next = replaceBlock(old, content);
    if (next === old) return;
    // Eén keer de versie van voor RawendOS bewaren.
    const backup = join(dirname(this.config.caddyDir), `${basename(target)}.voor-rawendos`);
    if (!old.includes(BEGIN)) await copyFile(target, backup);
    // Ter plekke overschrijven: een nieuw bestand zou Caddy niet zien (de koppeling volgt het oude).
    await writeFile(target, next);
  }

  /** De sites uit je eigen Caddyfile, zonder die van RawendOS. */
  async own() {
    const inline = this.config.caddyInline;
    const text = (inline ? await readFile(inline, 'utf8').catch(() => null) : null) ?? (await this.runtime.caddyConfig());
    return text ? ownSites(text) : [];
  }

  private file(site: string) {
    return join(this.config.caddyDir, `site-${site}.caddy`);
  }

  async current(site: string) {
    return readFile(this.file(site), 'utf8').catch(() => null);
  }

  /** Schrijft de nieuwe instelling en herlaadt Caddy. Lukt dat niet, dan komt de oude terug. */
  async apply(site: string, content: string | null, log: Log) {
    const previous = await this.current(site);
    if (previous === content) return;
    await this.write(this.file(site), content, previous, log);
  }

  /** Het adres van RawendOS zelf (deploy/install.sh vraagt dit als je eigenaarsaccount bestaat). */
  async applyPanel(content: string, log: Log) {
    const file = join(this.config.caddyDir, 'rawendos.caddy');
    await this.write(file, content, await readFile(file, 'utf8').catch(() => null), log);
  }

  private async write(file: string, content: string | null, previous: string | null, log: Log) {
    await mkdir(this.config.caddyDir, { recursive: true });
    const put = (text: string | null) => (text === null ? rm(file, { force: true }) : writeFile(file, text));
    await put(content);
    try {
      await this.sync();
      await this.runtime.reloadCaddy(log);
    } catch (error) {
      await put(previous);
      await this.sync().catch(() => {});
      await this.runtime.reloadCaddy(() => {}).catch(() => {});
      throw error;
    }
  }
}

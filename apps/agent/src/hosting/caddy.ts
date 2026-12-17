import { readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { RouteInput } from '@rawendos/shared';
import type { HostingConfig } from './config';
import { HostingError } from './files';
import type { Log } from './jobs';
import type { Runtime } from './runtime';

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
export function renderSite(input: RouteInput, root: string | null, config: HostingConfig) {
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
    if (!root) {
      // Nog niet gebouwd of leeg: het domein werkt al, met een nette tijdelijke pagina.
      lines.push('\theader Content-Type "text/html; charset=utf-8"', `\trespond "${page('Bijna klaar', 'Deze site wordt nog klaargezet.')}" 503`, '}', '');
      return lines.join('\n');
    }
    const caddyRoot = toCaddyPath(root, config);
    if (/["\s{}]/.test(caddyRoot)) throw new HostingError('Het pad van de site bevat tekens die Caddy niet aankan (spaties of aanhalingstekens).', 400, 'bad_path');
    lines.push(`\troot * ${caddyRoot}`);
    if (input.kind === 'build') lines.push('\ttry_files {path} /index.html');
    lines.push('\tfile_server');
  }
  lines.push('}', '');
  return lines.join('\n');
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

  private file(site: string) {
    return join(this.config.caddyDir, `site-${site}.caddy`);
  }

  async current(site: string) {
    return readFile(this.file(site), 'utf8').catch(() => null);
  }

  /** Schrijft de nieuwe instelling en herlaadt Caddy. Lukt dat niet, dan komt de oude terug. */
  async apply(site: string, content: string | null, log: Log) {
    await mkdir(this.config.caddyDir, { recursive: true });
    const previous = await this.current(site);
    if (previous === content) return;
    if (content === null) await rm(this.file(site), { force: true });
    else await writeFile(this.file(site), content);
    try {
      await this.runtime.reloadCaddy(log);
    } catch (error) {
      if (previous === null) await rm(this.file(site), { force: true });
      else await writeFile(this.file(site), previous);
      await this.runtime.reloadCaddy(() => {}).catch(() => {});
      throw error;
    }
  }
}

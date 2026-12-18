import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { appCatalog, checkAppValues, findApp, installAppSchema, type AppAction, type AppDef, type AppId, type AppList, type AppStatus, type ContainerInfo, type InstallAppInput, type Job } from '@rawendos/shared';
import { HostingError } from '../hosting/files';
import type { HostingService } from '../hosting/service';
import { parseEnv, renderEnv, templates } from './templates';

interface Installed {
  port: number;
  domain: string | null;
  installedAt: number;
  removed: boolean;
}

const PRIVATE_IFACE = /^(docker|br-|veth|virbr|tailscale|wg|tun|lo)/;

/** Adres van de server in je thuisnetwerk. */
export function localAddress(interfaces = networkInterfaces()): string | null {
  for (const [name, list] of Object.entries(interfaces)) {
    if (PRIVATE_IFACE.test(name)) continue;
    const a = list?.find((x) => x.family === 'IPv4' && !x.internal);
    if (a) return a.address;
  }
  return null;
}

const portFree = (port: number) =>
  new Promise<boolean>((done) => {
    const s = createServer();
    // EACCES (poort onder 1024) zegt niet dat hij bezet is; Docker mag die wel gebruiken.
    s.once('error', (e: NodeJS.ErrnoException) => done(e.code !== 'EADDRINUSE'));
    s.listen(port, '0.0.0.0', () => s.close(() => done(true)));
  });

const imageName = (image: string) => image.toLowerCase().split('@')[0]!.replace(/:[^/:]*$/, '');
const sameImage = (image: string, wanted: string) => {
  const name = imageName(image);
  return name === wanted || name.endsWith(`/${wanted}`);
};

/**
 * Apps-winkel: elke app is een docker compose-project in <home>/apps/app-<naam>.
 * Welke apps er zijn en hoe ze eruitzien ligt vast; van buiten komen alleen gecontroleerde waarden.
 */
export class AppStore {
  constructor(
    private readonly hosting: HostingService,
    private readonly timeZone = process.env.RAWENDOS_TZ ?? 'Europe/Brussels',
  ) {}

  private def(id: string): AppDef {
    const app = findApp(id);
    if (!app) throw new HostingError('Deze app bestaat niet.', 404, 'not_found');
    return app;
  }

  private dir(id: AppId) {
    return join(this.hosting.config.homeDir, 'apps', `app-${id}`);
  }

  private async info(id: AppId): Promise<Installed | null> {
    return readFile(join(this.dir(id), 'rawendos.json'), 'utf8').then((t) => JSON.parse(t) as Installed).catch(() => null);
  }

  private async saveInfo(id: AppId, info: Installed) {
    await writeFile(join(this.dir(id), 'rawendos.json'), JSON.stringify(info, null, 2));
  }

  private own(containers: ContainerInfo[], id: AppId) {
    const project = this.hosting.runtime.composeProject(this.dir(id));
    return containers.filter((c) => c.project === project);
  }

  async list(): Promise<AppList> {
    const containers = await this.hosting.runtime.containers();
    const apps = await Promise.all(
      appCatalog.map(async (app): Promise<AppStatus> => {
        const info = await this.info(app.id);
        const own = this.own(containers, app.id);
        const base = { id: app.id, busy: this.hosting.jobs.isBusy(`app-${app.id}`), hasData: !!info };
        if (info && !info.removed) {
          return { ...base, state: own.length && own.every((c) => c.state === 'running') ? 'running' : 'stopped', port: info.port, domain: info.domain, containers: own.map((c) => ({ name: c.name, state: c.state })), installedAt: info.installedAt };
        }
        // Een database die bij een ander project hoort (bv. van een site) telt niet als "deze app".
        const other = containers.filter((c) => sameImage(c.image, app.image) && (!c.project || !c.project.startsWith('app-')));
        const port = other.flatMap((c) => c.ports).map((p) => /(\d+)->/.exec(p)?.[1]).find(Boolean);
        return { ...base, state: other.length ? 'external' : 'none', port: other.length ? (port ? Number(port) : app.fixedPort ? app.port : null) : null, domain: null, containers: other.map((c) => ({ name: c.name, state: c.state })), installedAt: null };
      }),
    );
    return { source: this.hosting.runtime.source, host: localAddress(), apps };
  }

  private async checkPorts(app: AppDef, port: number) {
    const containers = await this.hosting.runtime.containers();
    const own = new Set(this.own(containers, app.id).map((c) => c.name));
    const ownPorts = new Set(containers.filter((c) => own.has(c.name)).flatMap((c) => c.ports.map((p) => Number(/(\d+)->/.exec(p)?.[1]))));
    for (const p of [port, ...(templates[app.id].extraPorts ?? [])]) {
      if (ownPorts.has(p)) continue;
      const user = containers.find((c) => !own.has(c.name) && c.ports.some((x) => Number(/(\d+)->/.exec(x)?.[1]) === p));
      if (user) throw new HostingError(`Poort ${p} is al in gebruik door ${user.name}.`, 409, 'port_taken');
      // Opnieuw instellen terwijl de app met host-netwerk draait: dan houdt ze haar eigen poort bezet.
      if (this.hosting.runtime.source === 'linux' && !(app.fixedPort && own.size) && !(await portFree(p))) throw new HostingError(`Poort ${p} is al in gebruik op de server.`, 409, 'port_taken');
    }
  }

  /** Installeren of opnieuw instellen. Bestaande gegevens blijven altijd staan. */
  async install(id: string, raw: InstallAppInput): Promise<Job> {
    const app = this.def(id);
    const input = installAppSchema.parse(raw);
    const port = app.fixedPort ? app.port : input.port;
    const checked = checkAppValues(app, input.values);
    if ('error' in checked) throw new HostingError(checked.error, 400, 'bad_values');
    const busyKey = `app-${app.id}`;
    if (this.hosting.jobs.isBusy(busyKey)) throw new HostingError('Deze app is al bezig.', 409, 'site_busy');
    await this.checkPorts(app, port);

    const { config, runtime } = this.hosting;
    const dir = this.dir(app.id);
    const before = await this.info(app.id);
    const host = localAddress();
    const previous = await readFile(join(dir, '.env'), 'utf8').then(parseEnv).catch(() => ({}) as Record<string, string>);
    const env: Record<string, string> = {
      ...checked.values,
      PORT: String(port),
      TZ: this.timeZone,
      HOME_DIR: config.homeDir.replaceAll('\\', '/'),
      SITES_DIR: config.sitesDir.replaceAll('\\', '/'),
      APP_DIR: dir.replaceAll('\\', '/'),
      PUID: String(config.uid ?? 1000),
      PGID: String(config.gid ?? 1000),
      BIND: checked.values.LAN === 'true' ? '0.0.0.0' : '127.0.0.1',
      URL: input.domain ? `https://${input.domain}` : `http://${host ?? 'localhost'}:${port}`,
      TRUSTED: ['localhost', host, host && `${host}:${port}`, input.domain].filter(Boolean).join(' '),
      // Dit wachtwoord zit in de bestaande gegevens: bij opnieuw instellen hetzelfde houden.
      DB_PASSWORD: previous.DB_PASSWORD ?? randomBytes(24).toString('hex'),
    };

    return this.hosting.jobs.start('install', busyKey, async (log) => {
      log(`${app.name} ${before && !before.removed ? 'opnieuw instellen' : 'installeren'}…`, 'step');
      for (const f of templates[app.id].folders ?? []) await mkdir(join(config.homeDir, f), { recursive: true });
      if (app.id === 'vscode') await mkdir(join(dir, 'home'), { recursive: true });
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'docker-compose.yml'), templates[app.id].compose);
      await writeFile(join(dir, '.env'), renderEnv(env), { mode: 0o600 });
      await this.saveInfo(app.id, { port, domain: input.domain, installedAt: before?.installedAt ?? Date.now(), removed: before?.removed ?? true });
      log('Downloaden en starten. De eerste keer kan dit enkele minuten duren.', 'step');
      await runtime.compose(dir, 'up', log);
      await this.saveInfo(app.id, { port, domain: input.domain, installedAt: before && !before.removed ? before.installedAt : Date.now(), removed: false });

      if (input.domain || before?.domain) {
        const { lines } = await this.hosting.route(busyKey, input.domain ? { domain: input.domain, mode: 'serve', kind: 'compose', port } : null).catch((e: Error) => {
          throw new HostingError(`${app.name} draait, maar het domein lukte niet: ${e.message}`, 502, 'route_failed');
        });
        lines.forEach((l) => log(l));
      }
      log(`${app.name} draait op poort ${port}.`, 'step');
    });
  }

  private async installed(id: string) {
    const app = this.def(id);
    const info = await this.info(app.id);
    if (!info || info.removed) throw new HostingError(`${app.name} is niet geïnstalleerd via RawendOS.`, 404, 'not_installed');
    return { app, info, dir: this.dir(app.id) };
  }

  async action(id: string, action: AppAction): Promise<Job> {
    const { app, dir } = await this.installed(id);
    const { runtime, jobs } = this.hosting;
    const label = { start: 'starten', stop: 'stoppen', restart: 'herstarten', update: 'bijwerken' }[action];
    return jobs.start('action', `app-${app.id}`, async (log) => {
      log(`${app.name} ${label}…`, 'step');
      if (action === 'update') await runtime.compose(dir, 'pull', log);
      await runtime.compose(dir, action === 'start' || action === 'update' ? 'up' : action, log);
    });
  }

  /** Met `purge` gaan ook de gegevens (Docker-volumes) weg. Mappen zoals ~/media blijven altijd staan. */
  async remove(id: string, purge: boolean): Promise<Job> {
    const app = this.def(id);
    const info = await this.info(app.id);
    if (!info) throw new HostingError(`${app.name} is niet geïnstalleerd via RawendOS.`, 404, 'not_installed');
    const dir = this.dir(app.id);
    return this.hosting.jobs.start('delete', `app-${app.id}`, async (log) => {
      log(`${app.name} verwijderen…`, 'step');
      await this.hosting.runtime.compose(dir, purge ? 'purge' : 'down', log);
      if (info.domain) await this.hosting.route(`app-${app.id}`, null).catch((e: Error) => log(`Domein niet losgekoppeld: ${e.message}`, 'error'));
      if (purge) {
        await rm(dir, { recursive: true, force: true });
        log('Alle gegevens van de app zijn gewist.');
      } else {
        await this.saveInfo(app.id, { ...info, domain: null, removed: true });
        log('De gegevens zijn bewaard. Installeer je de app opnieuw, dan staat alles er nog.');
      }
    });
  }

  /** Wachtwoorden die bij de installatie gekozen zijn. */
  async secrets(id: string): Promise<{ label: string; value: string }[]> {
    const { app, dir } = await this.installed(id);
    const env = parseEnv(await readFile(join(dir, '.env'), 'utf8').catch(() => ''));
    return app.fields.filter((f) => f.type === 'password' && env[f.key]).map((f) => ({ label: f.label, value: env[f.key]! }));
  }

  /** Huidige keuzes (zonder wachtwoorden), om het formulier mee in te vullen. */
  async values(id: string): Promise<Record<string, string>> {
    const { app, dir } = await this.installed(id);
    const env = parseEnv(await readFile(join(dir, '.env'), 'utf8').catch(() => ''));
    return Object.fromEntries(app.fields.filter((f) => f.type !== 'password' && env[f.key] !== undefined).map((f) => [f.key, env[f.key]!]));
  }
}

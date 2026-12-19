import { cp, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import type { Readable } from 'node:stream';
import {
  DEFAULT_PROTECTED,
  siteNameSchema,
  type ContainerAction,
  type ContainerInfo,
  type ContainerList,
  type Job,
  type LogChunk,
  type ProjectCandidate,
  type RouteInput,
  type RouteResult,
  type SiteAction,
  type SiteFiles,
  type SiteHints,
} from '@rawendos/shared';
import { CaddySites, mountedPath, renderPanel, renderSite } from './caddy';
import type { HostingConfig } from './config';
import { Backups, clearExcept, detect, dirSize, exists, extractZip, findBuildOutput, HostingError, inside, saveUpload, SKIP_DIRS, syncInto } from './files';
import { Jobs, type Log } from './jobs';
import type { Runtime } from './runtime';

interface Registry {
  /** Bestaande projecten buiten de sitesmap: naam -> pad. */
  linked: Record<string, string>;
  /** Laatste route per site, zodat de agent ze na bouwen of terugzetten opnieuw kan toepassen. */
  routes: Record<string, RouteInput>;
}

const MARKERS = ['index.html', 'package.json', 'docker-compose.yml', 'compose.yml', 'docker-compose.yaml', 'compose.yaml', 'public/index.html', 'dist/index.html', 'build/index.html'];
/** Mappen waar nooit je eigen websites in staan; overslaan houdt het zoeken snel. */
const NO_PROJECTS = new Set(['node_modules', 'snap', 'go', 'vendor', 'venv', '__pycache__', 'Downloads', 'Pictures', 'Music', 'Videos', 'lost+found']);
/** Zoveel mappen bekijken we hoogstens. */
const MAX_DIRS = 3000;
/** Poorten die geen website zijn: ssh, dns, https en databases. */
const NOT_WEB = new Set([22, 53, 443, 853, 1433, 3306, 5432, 6379, 11211, 27017]);
/** Kopie van gebouwde sites die buiten de mappen van Caddy staan. */
const PUBLISHED = '.gepubliceerd';

/** "8090->3000/tcp" of "127.0.0.1:8090->3000/tcp": de poort op de server en die in de container. */
function webPort(text: string) {
  const m = /^(?:(.*):)?(\d+)->(\d+)\/tcp$/.exec(text);
  if (!m || NOT_WEB.has(Number(m[3]))) return null;
  return { port: Number(m[2]), local: /^(127\.|\[?::1\]?$)/.test(m[1] ?? '') };
}

const CONTAINER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

/**
 * Alle hosting-opdrachten die de agent mag uitvoeren. De API zegt wat er moet gebeuren;
 * de agent controleert namen en paden zelf en werkt alleen in de toegestane mappen.
 */
export class HostingService {
  readonly jobs = new Jobs();
  private readonly backups: Backups;
  private readonly caddy: CaddySites;
  private registry: Registry = { linked: {}, routes: {} };

  constructor(
    readonly config: HostingConfig,
    readonly runtime: Runtime,
  ) {
    this.backups = new Backups(join(config.dataDir, 'backups'), config.keepBackups);
    this.caddy = new CaddySites(config, runtime);
  }

  async init() {
    await mkdir(this.config.sitesDir, { recursive: true });
    await mkdir(this.config.dataDir, { recursive: true });
    try {
      this.registry = { linked: {}, routes: {}, ...JSON.parse(await readFile(this.registryFile, 'utf8')) };
    } catch {
      // nog geen register
    }
  }

  private get registryFile() {
    return join(this.config.dataDir, 'sites.json');
  }

  private async saveRegistry() {
    await writeFile(this.registryFile, JSON.stringify(this.registry, null, 2));
  }

  private name(raw: string) {
    const parsed = siteNameSchema.safeParse(raw);
    if (!parsed.success) throw new HostingError('Ongeldige sitenaam.', 400, 'bad_name');
    return parsed.data;
  }

  /** Map van een site: gekoppeld project, of <sitesDir>/<naam>. */
  private dir(name: string) {
    return this.registry.linked[name] ?? inside(this.config.sitesDir, name);
  }

  // ---------------------------------------------------------------- containers

  async containers(): Promise<ContainerList> {
    return { source: this.runtime.source, containers: await this.runtime.containers() };
  }

  private async container(name: string) {
    if (!CONTAINER_NAME.test(name)) throw new HostingError('Ongeldige containernaam.', 400, 'bad_name');
    const found = (await this.runtime.containers()).find((c) => c.name === name);
    if (!found) throw new HostingError('Container niet gevonden.', 404, 'not_found');
    return found;
  }

  async containerAction(name: string, action: ContainerAction) {
    await this.container(name);
    await this.runtime.containerAction(name, action);
  }

  async containerLogs(name: string, since: number | undefined, tail: number): Promise<LogChunk> {
    await this.container(name);
    return this.runtime.containerLogs(name, { since, tail: Math.min(Math.max(tail, 10), 2000) });
  }

  // ---------------------------------------------------------------- sites bekijken

  /** De containers van een compose-map. Docker kent de map zelf; de projectnaam kan anders zijn dan de mapnaam. */
  private async containersOf(dir: string): Promise<ContainerInfo[]> {
    const project = this.runtime.composeProject(dir);
    const real = await realpath(dir).catch(() => dir);
    return (await this.runtime.containers().catch(() => [])).filter((c) => (c.dir ? c.dir === dir || c.dir === real : c.project === project));
  }

  /** Wat we zelf kunnen vinden om een domein te koppelen: open poorten en domeinen uit je eigen Caddyfile. */
  async hints(rawName: string): Promise<SiteHints> {
    const dir = this.dir(this.name(rawName));
    const compose = (await detect(dir)).kind === 'compose';
    const containers = compose ? await this.containersOf(dir) : [];
    const ports = new Map<number, SiteHints['ports'][number]>();
    for (const c of containers) {
      for (const text of c.ports) {
        const p = webPort(text);
        // Staat een poort zowel op 127.0.0.1 als op het netwerk open, dan telt het netwerk.
        if (p && (!ports.has(p.port) || !p.local)) ports.set(p.port, { ...p, container: c.name });
      }
    }
    const names = containers.map((c) => c.name.toLowerCase());
    const points = (body: string) =>
      compose
        ? [...body.matchAll(/reverse_proxy\s+(.+)$/gm)].some((m) =>
            m[1]!.split(/\s+/).some((to) => {
              const [host, port] = to.toLowerCase().replace(/^https?:\/\//, '').split(':');
              return names.includes(host!) || (ports.has(Number(port)) && /^(localhost|[\d.]+|host\.docker\.internal)$/.test(host!));
            }),
          )
        : [...body.matchAll(/^root\s+(?:\*\s+)?(\S+)/gm)].some((m) => m[1]!.split('/').includes(basename(dir)));
    const own = await this.caddy.own().catch(() => []);
    return { ports: [...ports.values()].sort((a, b) => a.port - b.port), domains: [...new Set(own.filter((s) => points(s.body)).flatMap((s) => s.domains))] };
  }

  async site(rawName: string): Promise<SiteFiles> {
    const name = this.name(rawName);
    const dir = this.dir(name);
    if (!(await exists(dir))) throw new HostingError('Deze site heeft nog geen bestanden op de server.', 404, 'not_found');
    const found = await detect(dir);
    const containers = found.kind === 'compose' ? (await this.containersOf(dir)).map((c) => ({ name: c.name, state: c.state })) : [];
    return {
      name,
      path: dir,
      kind: found.kind,
      framework: found.framework,
      publicDir: found.publicDir,
      size: await dirSize(dir),
      updatedAt: (await stat(dir)).mtimeMs,
      linked: name in this.registry.linked,
      containers,
    };
  }

  /**
   * Projecten die je als website kan koppelen: in de sitesmap en de thuismap (drie niveaus diep), op
   * gebruikelijke plaatsen zoals /var/www, en alles wat al als compose-project in Docker draait.
   */
  async projects(): Promise<ProjectCandidate[]> {
    const { sitesDir, homeDir, dataDir, extraRoots = [], panelDir } = this.config;
    const out = new Map<string, ProjectCandidate>();
    const skip = new Set([sitesDir, dataDir, panelDir]);
    // Apps uit de winkel beheer je bij Apps.
    const isStoreApp = (path: string) => path.startsWith(join(homeDir, 'apps', 'app-'));
    let budget = MAX_DIRS;

    const add = async (path: string) => {
      if (out.has(path) || skip.has(path) || isStoreApp(path)) return true;
      if (!(await Promise.all(MARKERS.map((f) => exists(join(path, f))))).some(Boolean)) return false;
      if (await this.isPanel(path)) return true;
      const found = await detect(path);
      const empty = found.kind === 'static' && !(await exists(join(path, found.publicDir ?? '.', 'index.html')));
      out.set(path, {
        name: basename(path),
        path,
        kind: found.kind,
        problem: empty ? 'Dit is een Node-app zonder bouwopdracht en zonder index.html. Voeg een docker-compose.yml toe; dan kan RawendOS ze starten.' : null,
      });
      return true;
    };
    const walk = async (dir: string, depth: number) => {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || NO_PROJECTS.has(entry.name) || budget-- <= 0) continue;
        const path = join(dir, entry.name);
        // In een project zelf zoeken we niet verder.
        if (!(await add(path)) && depth > 1) await walk(path, depth - 1);
      }
    };
    await walk(sitesDir, 3);
    await walk(homeDir, 3);
    for (const root of extraRoots) await walk(root, 2);
    for (const c of await this.runtime.containers().catch(() => [])) if (c.dir && (await exists(c.dir))) await add(c.dir);
    // Wat nog niet kan, staat onderaan.
    return [...out.values()].sort((a, b) => Number(!!a.problem) - Number(!!b.problem) || a.name.localeCompare(b.name));
  }

  // ---------------------------------------------------------------- uploaden en bouwen

  /** Nieuwe versie van een site (zip). Eerst een backup, dan bijwerken zonder beschermde bestanden te overschrijven. */
  async deploy(rawName: string, body: Readable, protectedPaths: string[]): Promise<Job> {
    const name = this.name(rawName);
    if (this.jobs.isBusy(name)) throw new HostingError('Er loopt al een taak voor deze site.', 409, 'site_busy');
    const dir = this.dir(name);
    const staging = inside(this.config.dataDir, 'staging', `${name}-${Date.now()}`);
    const zipPath = `${staging}.zip`;
    // De upload moet binnen zijn voordat de taak start, anders blijft de verbinding hangen.
    const size = await saveUpload(body, zipPath, this.config.maxUpload).catch(async (e) => {
      await rm(zipPath, { force: true });
      throw e;
    });

    return this.jobs.start('deploy', name, async (log) => {
      try {
        log(`Upload ontvangen (${(size / 1024 / 1024).toFixed(1)} MB).`, 'step');
        const { root, files } = await extractZip(zipPath, staging).catch((e: unknown) => {
          throw e instanceof HostingError ? e : new HostingError('Dit is geen geldige zip.', 400, 'bad_zip');
        });
        if (!files) throw new HostingError('De upload is leeg.', 400, 'empty');
        log(`${files} bestanden uitgepakt.`);

        const backup = await this.backups.create(name, dir, 'deploy');
        if (backup) log('Backup gemaakt van de vorige versie.', 'step');

        const keep = [...new Set([...DEFAULT_PROTECTED, ...protectedPaths])];
        const { copied, kept } = await syncInto(root, dir, keep);
        log(`${copied} bestanden bijgewerkt${kept ? `, ${kept} beschermd en niet overschreven` : ''}.`, 'step');
        await this.afterChange(name, dir, log);
      } finally {
        await rm(staging, { recursive: true, force: true });
        await rm(zipPath, { force: true });
      }
    });
  }

  /** Een bestaand project op de server koppelen (zonder bestanden te verplaatsen). */
  async link(rawName: string, path: string): Promise<SiteFiles> {
    const name = this.name(rawName);
    const candidate = (await this.projects()).find((p) => p.path === path);
    if (!candidate) throw new HostingError('Dit project staat niet in de lijst van gevonden projecten.', 400, 'not_a_project');
    if (candidate.problem) throw new HostingError(candidate.problem, 400, 'not_ready');
    const inSites = relative(this.config.sitesDir, path) === name;
    if (!inSites) {
      if (await exists(inside(this.config.sitesDir, name))) throw new HostingError('Er staat al een site met deze naam in de sitesmap.', 409, 'name_taken');
      this.registry.linked[name] = path;
      await this.saveRegistry();
    }
    return this.site(name);
  }

  /** Is dit de code van RawendOS zelf? Dat is geen website: het heeft al zijn eigen adres. */
  private async isPanel(dir: string) {
    const pkg = await readFile(join(dir, 'package.json'), 'utf8').then((t) => JSON.parse(t) as { name?: string }).catch(() => null);
    return pkg?.name === 'rawendos';
  }

  /** Na nieuwe bestanden: bouwen of de containers bijwerken, en de route opnieuw toepassen. */
  private async afterChange(name: string, dir: string, log: Log) {
    const found = await detect(dir);
    if (found.kind === 'build') {
      log(`Bouwen (${found.framework ?? 'npm'})…`, 'step');
      await this.runtime.build(dir, log);
      const out = await findBuildOutput(dir);
      if (!out) throw new HostingError('Bouwen gelukt, maar er is geen map met index.html gevonden (dist of build).', 500, 'no_output');
      log(`Gebouwde site staat in ${out}.`);
    } else if (found.kind === 'compose') {
      log('Docker-app opnieuw bouwen en starten…', 'step');
      await this.runtime.compose(dir, 'up', log);
    } else {
      log('Gewone website: niets te bouwen.');
    }
    const route = this.registry.routes[name];
    if (route) {
      // De nieuwe versie staat er; lukt het domein niet (bv. poort ontbreekt), dan staat dat in het verslag.
      await this.applyRoute(name, { ...route, kind: found.kind }, log).catch((e: Error) => log(`Domein niet bijgewerkt: ${e.message}`, 'error'));
    }
  }

  async action(rawName: string, action: SiteAction): Promise<Job> {
    const name = this.name(rawName);
    const dir = this.dir(name);
    if (!(await exists(dir))) throw new HostingError('Deze site heeft nog geen bestanden op de server.', 404, 'not_found');
    const found = await detect(dir);
    return this.jobs.start(action === 'rebuild' ? 'build' : 'action', name, async (log) => {
      if (action === 'rebuild') {
        log('Opnieuw bouwen.', 'step');
        return this.afterChange(name, dir, log);
      }
      if (found.kind !== 'compose') {
        log('Een gewone site heeft geen container; ze wordt aan- of uitgezet via haar domein.');
        return;
      }
      log(`Containers: ${action === 'start' ? 'starten' : action === 'stop' ? 'stoppen' : 'herstarten'}…`, 'step');
      await this.runtime.compose(dir, action === 'start' ? 'up' : action, log);
    });
  }

  async siteLogs(rawName: string, since: number | undefined, tail: number): Promise<LogChunk> {
    const name = this.name(rawName);
    const dir = this.dir(name);
    if ((await detect(dir)).kind !== 'compose') return { lines: [], until: Date.now() };
    return this.runtime.composeLogs(dir, { since, tail: Math.min(Math.max(tail, 10), 2000) });
  }

  // ---------------------------------------------------------------- domein (Caddy)

  async publishPanel(domain: string, port: number) {
    await this.caddy.applyPanel(renderPanel(domain, port, this.config), () => {});
    return { ok: true };
  }

  async route(rawName: string, input: RouteInput | null): Promise<RouteResult> {
    const name = this.name(rawName);
    const lines: string[] = [];
    const log: Log = (t) => lines.push(t);
    let result = { port: null as number | null, external: false };
    if (input === null) {
      delete this.registry.routes[name];
      await this.caddy.apply(name, null, log);
      await rm(this.published(name), { recursive: true, force: true });
    } else {
      const dir = this.dir(name);
      const kind = (await exists(dir)) ? (await detect(dir)).kind : input.kind;
      result = await this.applyRoute(name, { ...input, kind }, log);
    }
    await this.saveRegistry();
    return { lines, ...result };
  }

  private async applyRoute(name: string, input: RouteInput, log: Log) {
    const dir = this.dir(name);
    if (await this.isPanel(dir)) throw new HostingError('Dit is de code van RawendOS zelf. Die heeft al een eigen adres en hoort niet bij je websites; je mag ze hier weghalen.', 409, 'is_panel');

    const external = (await this.caddy.own().catch(() => [])).some((s) => s.domains.includes(input.domain));
    if (external && input.mode === 'maintenance') throw new HostingError(`${input.domain} staat in je eigen Caddyfile. Onderhoud aanzetten kan pas als je dat stuk daar weghaalt.`, 409, 'own_caddy');
    const port = input.kind === 'compose' && input.mode === 'serve' && !external ? await this.choosePort(name, input.port) : input.port;
    const route = { ...input, port };

    if (external) {
      // Twee keer hetzelfde domein weigert Caddy. Het werkt al, dus blijven we eraf.
      await this.caddy.apply(name, null, log);
      log(`${input.domain} staat al in je eigen Caddyfile; RawendOS laat dat zo.`);
    } else {
      const served = input.mode === 'serve' && input.kind !== 'compose' ? await this.serveDir(name, dir, log) : null;
      await this.caddy.apply(name, renderSite(route, served?.root ?? null, this.config, served?.caddyRoot), log);
    }
    this.registry.routes[name] = route;
    await this.saveRegistry();
    return { port, external };
  }

  /** De opgegeven poort, of de enige open poort van de app. */
  private async choosePort(name: string, given: number | null) {
    const { ports } = await this.hints(name).catch(() => ({ ports: [] as SiteHints['ports'] }));
    // Staat Caddy rechtstreeks op de server, dan kan het wel bij 127.0.0.1.
    const reachable = this.config.upstreamHost === '127.0.0.1' ? ports : ports.filter((p) => !p.local);
    const closed = given ? ports.find((p) => p.port === given && !reachable.includes(p)) : !reachable.length && ports[0];
    if (closed) {
      throw new HostingError(`Poort ${closed.port} van deze app is enkel open op 127.0.0.1, en daar kan Caddy niet bij. Zet in docker-compose.yml bij ports "${this.config.upstreamHost}:${closed.port}:…" in plaats van "127.0.0.1:${closed.port}:…" en klik op Opnieuw bouwen.`, 409, 'port_local');
    }
    if (given) return given;
    if (reachable.length === 1) return reachable[0]!.port;
    throw new HostingError(
      reachable.length ? `Deze app heeft meer dan één open poort (${reachable.map((p) => p.port).join(', ')}). Kies welke bij het domein hoort.` : 'RawendOS vindt geen open poort bij deze app. Draait ze? Vul anders zelf de poort in.',
      400,
      'port_required',
    );
  }

  private published(name: string) {
    return inside(this.config.sitesDir, PUBLISHED, name);
  }

  /**
   * De map die Caddy moet tonen, en het pad daarvan in de Caddy-container. Ziet Caddy het project niet
   * (bv. omdat het buiten de sitesmap staat), dan komt er een kopie in de sitesmap.
   */
  private async serveDir(name: string, dir: string, log: Log): Promise<{ root: string | null; caddyRoot?: string }> {
    const found = (await exists(dir)) ? await detect(dir) : null;
    const publicDir = found?.kind === 'build' ? await findBuildOutput(dir) : found?.publicDir;
    const root = publicDir ? join(dir, ...publicDir.split('/').filter((p) => p !== '.')) : null;
    const mounts = await this.runtime.caddyMounts();
    if (!mounts) return { root };

    const copy = this.published(name);
    const direct = mountedPath(root ?? dir, mounts);
    if (direct) {
      await rm(copy, { recursive: true, force: true });
      return root ? { root, caddyRoot: direct } : { root };
    }
    const viaCopy = mountedPath(copy, mounts);
    if (!viaCopy) {
      const { sitesDir } = this.config;
      throw new HostingError(`Caddy kan je websites niet zien. Zet in de docker-compose van Caddy bij volumes: ${sitesDir}:${sitesDir}:ro en start Caddy opnieuw (docker compose up -d).`, 409, 'caddy_blind');
    }
    if (!root) return { root };
    const next = `${copy}.nieuw`;
    await rm(next, { recursive: true, force: true });
    await mkdir(join(this.config.sitesDir, PUBLISHED), { recursive: true });
    await cp(root, next, { recursive: true, filter: (from) => from === root || (!SKIP_DIRS.has(basename(from)) && !basename(from).startsWith('.env')) });
    await rm(copy, { recursive: true, force: true });
    await rename(next, copy);
    log('Site klaargezet in de sitesmap, waar Caddy ze kan zien.');
    return { root: copy, caddyRoot: viaCopy };
  }

  // ---------------------------------------------------------------- backups

  backupsOf(rawName: string) {
    return this.backups.list(this.name(rawName));
  }

  async restore(rawName: string, id: string, protectedPaths: string[]): Promise<Job> {
    const name = this.name(rawName);
    const dir = this.dir(name);
    const source = this.backups.path(name, id);
    if (!(await exists(source))) throw new HostingError('Deze backup bestaat niet meer.', 404, 'not_found');
    return this.jobs.start('restore', name, async (log) => {
      log('Backup maken van de huidige versie…', 'step');
      await this.backups.create(name, dir, 'restore');
      const keep = [...new Set([...DEFAULT_PROTECTED, ...protectedPaths])];
      await clearExcept(dir, keep);
      const { copied } = await syncInto(source, dir, keep);
      await rm(join(dir, '.rawendos-backup.json'), { force: true });
      log(`${copied} bestanden teruggezet.`, 'step');
      await this.afterChange(name, dir, log);
    });
  }

  // ---------------------------------------------------------------- verwijderen

  /** Haalt een site offline. Met `purge` gaat de map naar de backups (_verwijderd); gekoppelde projecten blijven staan. */
  async remove(rawName: string, purge: boolean): Promise<Job> {
    const name = this.name(rawName);
    const dir = this.dir(name);
    const linked = name in this.registry.linked;
    return this.jobs.start('delete', name, async (log) => {
      await this.caddy.apply(name, null, log);
      delete this.registry.routes[name];
      await rm(this.published(name), { recursive: true, force: true });
      log('Domein losgekoppeld.', 'step');
      if (await exists(dir)) {
        if ((await detect(dir)).kind === 'compose') {
          log('Containers stoppen en verwijderen…', 'step');
          await this.runtime.compose(dir, 'down', log).catch((e: Error) => log(e.message, 'error'));
        }
        if (purge && !linked) {
          const target = await this.backups.archive(name, dir);
          log(`Bestanden verplaatst naar ${basename(target)} bij de backups (nog terug te halen).`, 'step');
        } else if (linked) {
          log('Gekoppeld project: de bestanden blijven staan.');
        }
      }
      delete this.registry.linked[name];
      await this.saveRegistry();
    });
  }
}

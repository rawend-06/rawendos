import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import type { Readable } from 'node:stream';
import {
  DEFAULT_PROTECTED,
  siteNameSchema,
  type ContainerAction,
  type ContainerList,
  type Job,
  type LogChunk,
  type ProjectCandidate,
  type RouteInput,
  type SiteAction,
  type SiteFiles,
} from '@rawendos/shared';
import { CaddySites, renderPanel, renderSite } from './caddy';
import type { HostingConfig } from './config';
import { Backups, clearExcept, detect, dirSize, exists, extractZip, findBuildOutput, HostingError, inside, saveUpload, syncInto } from './files';
import { Jobs, type Log } from './jobs';
import type { Runtime } from './runtime';

interface Registry {
  /** Bestaande projecten buiten de sitesmap: naam -> pad. */
  linked: Record<string, string>;
  /** Laatste route per site, zodat de agent ze na bouwen of terugzetten opnieuw kan toepassen. */
  routes: Record<string, RouteInput>;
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

  async site(rawName: string): Promise<SiteFiles> {
    const name = this.name(rawName);
    const dir = this.dir(name);
    if (!(await exists(dir))) throw new HostingError('Deze site heeft nog geen bestanden op de server.', 404, 'not_found');
    const found = await detect(dir);
    const project = this.runtime.composeProject(dir);
    const containers =
      found.kind === 'compose'
        ? (await this.runtime.containers().catch(() => [])).filter((c) => c.project === project).map((c) => ({ name: c.name, state: c.state }))
        : [];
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

  /** Mappen met een site of app erin: in de sitesmap en één niveau diep in de thuismap. */
  async projects(): Promise<ProjectCandidate[]> {
    const out: ProjectCandidate[] = [];
    const seen = new Set<string>();
    for (const root of [this.config.sitesDir, this.config.homeDir]) {
      let entries;
      try {
        entries = await readdir(root, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const path = join(root, entry.name);
        if (path === this.config.sitesDir || path === this.config.dataDir || seen.has(path)) continue;
        const hasMarker = await Promise.all(['index.html', 'package.json', 'docker-compose.yml', 'compose.yml', 'docker-compose.yaml', 'compose.yaml'].map((f) => exists(join(path, f))));
        if (!hasMarker.some(Boolean)) continue;
        seen.add(path);
        out.push({ name: entry.name, path, kind: (await detect(path)).kind });
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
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
    const inSites = relative(this.config.sitesDir, path) === name;
    if (!inSites) {
      if (await exists(inside(this.config.sitesDir, name))) throw new HostingError('Er staat al een site met deze naam in de sitesmap.', 409, 'name_taken');
      this.registry.linked[name] = path;
      await this.saveRegistry();
    }
    return this.site(name);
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

  async route(rawName: string, input: RouteInput | null) {
    const name = this.name(rawName);
    const lines: string[] = [];
    const log: Log = (t) => lines.push(t);
    if (input === null) {
      delete this.registry.routes[name];
      await this.caddy.apply(name, null, log);
    } else {
      const dir = this.dir(name);
      const kind = (await exists(dir)) ? (await detect(dir)).kind : input.kind;
      await this.applyRoute(name, { ...input, kind }, log);
    }
    await this.saveRegistry();
    return { lines };
  }

  private async applyRoute(name: string, input: RouteInput, log: Log) {
    const dir = this.dir(name);
    let root: string | null = null;
    if (input.mode === 'serve' && input.kind !== 'compose') {
      const found = await detect(dir);
      const publicDir = found.kind === 'build' ? await findBuildOutput(dir) : found.publicDir;
      root = publicDir ? join(dir, ...publicDir.split('/').filter((p) => p !== '.')) : null;
    }
    await this.caddy.apply(name, renderSite(input, root, this.config), log);
    this.registry.routes[name] = input;
    await this.saveRegistry();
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

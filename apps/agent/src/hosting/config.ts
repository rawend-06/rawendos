import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Waar alles staat op de server. Alle paden zijn absoluut; de agent werkt nooit buiten
 * de sitesmap, de thuismap (voor gekoppelde projecten) en zijn eigen datamap.
 */
export interface HostingConfig {
  /** Nieuwe sites komen in <sitesDir>/<naam>. */
  sitesDir: string;
  /** Hier zoekt de agent bestaande projecten om te koppelen (drie niveaus diep). */
  homeDir: string;
  /** Andere plaatsen waar websites vaak staan, bv. /var/www (twee niveaus diep). */
  extraRoots?: string[];
  /** Installatiemap van RawendOS zelf; telt niet als website. */
  panelDir?: string | null;
  /** Backups, tijdelijke uploads en de lijst met gekoppelde projecten. */
  dataDir: string;
  /** Map met de Caddy-instellingen per site (site-<naam>.caddy). */
  caddyDir: string;
  /** Pad van de Caddyfile op de server zelf, als Caddy de map hierboven niet kan zien. */
  caddyInline: string | null;
  /** Zo heet de sitesmap in de Caddy-container (als die anders gekoppeld is). */
  caddySitesRoot: string;
  /** Adres van de server, gezien vanuit de Caddy-container (voor Docker-apps met een poort). */
  upstreamHost: string;
  caddyContainer: string;
  caddyfile: string;
  /** Gebruiker en groep voor het bouwen in Docker, zodat bestanden van jou blijven. */
  uid: number | null;
  gid: number | null;
  /** Grootste upload (bytes). */
  maxUpload: number;
  /** Hoeveel backups per site bewaard blijven. */
  keepBackups: number;
}

export function hostingConfig(mode: string): HostingConfig {
  const env = process.env;
  // Demo: alles in apps/agent/.demo (de agent start in zijn eigen map).
  const demoRoot = resolve(process.cwd(), '.demo');
  const home = env.RAWENDOS_HOME_DIR ?? (mode === 'linux' ? homedir() : join(demoRoot, 'home'));
  const sitesDir = resolve(env.RAWENDOS_SITES_DIR ?? join(home, 'sites'));
  const dataDir = resolve(env.RAWENDOS_DATA_DIR ?? (mode === 'linux' ? join(home, '.rawendos') : join(demoRoot, 'data')));
  return {
    sitesDir,
    homeDir: resolve(home),
    extraRoots: (env.RAWENDOS_PROJECT_ROOTS ?? (mode === 'linux' ? '/var/www,/srv,/opt' : '')).split(',').map((p) => p.trim()).filter(Boolean),
    panelDir: env.RAWENDOS_APP_DIR || null,
    dataDir,
    caddyDir: resolve(env.RAWENDOS_CADDY_DIR ?? join(dataDir, 'caddy')),
    caddyInline: env.RAWENDOS_CADDY_INLINE || null,
    caddySitesRoot: env.RAWENDOS_CADDY_SITES_ROOT ?? sitesDir,
    upstreamHost: env.RAWENDOS_UPSTREAM_HOST ?? '172.17.0.1',
    caddyContainer: env.RAWENDOS_CADDY_CONTAINER ?? 'caddy',
    caddyfile: env.RAWENDOS_CADDYFILE ?? '/etc/caddy/Caddyfile',
    uid: typeof process.getuid === 'function' ? process.getuid() : null,
    gid: typeof process.getgid === 'function' ? process.getgid() : null,
    maxUpload: Number(env.RAWENDOS_MAX_UPLOAD_MB ?? 1024) * 1024 * 1024,
    keepBackups: Number(env.RAWENDOS_KEEP_BACKUPS ?? 5),
  };
}

import { z } from 'zod';
import type { MetricsSource } from './metrics';

/**
 * Hosting: websites, containers en taken (deploy, bouwen, terugzetten).
 * De agent voert de opdrachten uit op de server; de API bewaart de instellingen per site.
 */

// ---------------------------------------------------------------- namen en domeinen

/** Naam van een site: kleine letters, cijfers en streepjes. Wordt ook mapnaam en containerprefix. */
export const siteNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/, 'Gebruik kleine letters, cijfers en streepjes (max. 40 tekens)');

/** Een domeinnaam zoals portfolio.duckdns.org. */
export const domainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, 'Dit is geen geldig domein, bv. mijnsite.duckdns.org');

export const portSchema = z.number().int().min(1).max(65535);

/** Een pad binnen een site dat nooit overschreven wordt (bv. .env, data, uploads). */
export const protectedPathSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((p) => !p.includes('..') && !p.startsWith('/') && !p.includes('\\'), 'Gebruik een pad binnen de site, zonder ..');

export const DEFAULT_PROTECTED = ['.env', 'data', 'uploads'] as const;

// ---------------------------------------------------------------- containers

export type ContainerState = 'running' | 'exited' | 'paused' | 'restarting' | 'created' | 'dead' | 'removing';

export interface ContainerInfo {
  id: string;
  name: string;
  image: string;
  state: ContainerState;
  /** Leesbare status van Docker, bv. "Up 3 hours". */
  status: string;
  ports: string[];
  /** Processor in procent van één kern (zoals docker stats), null als onbekend. */
  cpu: number | null;
  memory: number | null;
  memoryLimit: number | null;
  /** docker compose-project, als de container daarbij hoort. */
  project: string | null;
  /** Map van het compose-project op de server, als Docker die kent. */
  dir?: string | null;
  createdAt: number;
}

export interface ContainerList {
  source: MetricsSource;
  containers: ContainerInfo[];
}

export const containerActions = ['start', 'stop', 'restart'] as const;
export type ContainerAction = (typeof containerActions)[number];

export interface LogLine {
  /** Tijdstip in ms, of null als de regel er geen heeft. */
  t: number | null;
  text: string;
  stream?: 'stdout' | 'stderr';
}

export interface LogChunk {
  lines: LogLine[];
  /** Geef dit mee als `since` om alleen nieuwe regels op te halen. */
  until: number;
}

// ---------------------------------------------------------------- sites (zoals de agent ze ziet)

/** static = gewone html, build = Vite/React/Vue/Angular die gebouwd wordt, compose = Docker-app. */
export type SiteKind = 'static' | 'build' | 'compose';
export type Framework = 'vite' | 'react' | 'vue' | 'angular' | 'other';

export interface SiteFiles {
  name: string;
  path: string;
  kind: SiteKind;
  framework: Framework | null;
  /** Map die Caddy toont (voor static en build). */
  publicDir: string | null;
  size: number;
  updatedAt: number;
  /** Staat de site buiten de sitesmap (gekoppeld bestaand project)? */
  linked: boolean;
  /** Containers van deze site (alleen compose). */
  containers: { name: string; state: ContainerState }[];
}

export interface ProjectCandidate {
  name: string;
  path: string;
  kind: SiteKind;
  /** Waarom dit project nog niet als website kan, of null. */
  problem: string | null;
}

/** Wat RawendOS zelf vindt om een domein te koppelen. */
export interface SiteHints {
  /** Open poorten van de Docker-app. `local`: enkel bereikbaar op de server zelf, dus niet voor Caddy. */
  ports: { port: number; container: string; local: boolean }[];
  /** Domeinen uit je eigen Caddyfile die naar deze app wijzen. */
  domains: string[];
}

export interface RouteResult {
  lines: string[];
  /** De gebruikte poort (ook als RawendOS ze zelf vond). */
  port: number | null;
  /** Het domein staat in je eigen Caddyfile; RawendOS laat dat zo. */
  external: boolean;
}

export interface BackupInfo {
  id: string;
  createdAt: number;
  size: number;
  reason: 'deploy' | 'restore' | 'delete';
}

export type RouteMode = 'serve' | 'maintenance' | 'offline';

export interface RouteInput {
  domain: string;
  mode: RouteMode;
  kind: SiteKind;
  port: number | null;
}

// ---------------------------------------------------------------- taken

export type JobState = 'running' | 'done' | 'failed';
export type JobKind = 'deploy' | 'build' | 'restore' | 'link' | 'action' | 'delete' | 'install' | 'backup';

export interface JobLine {
  t: number;
  level: 'step' | 'info' | 'error' | 'done';
  text: string;
}

export interface Job {
  id: string;
  kind: JobKind;
  site: string;
  state: JobState;
  startedAt: number;
  endedAt: number | null;
  lines: JobLine[];
  /** Totaal aantal regels; met `from` haal je alleen nieuwe op. */
  total: number;
}

// ---------------------------------------------------------------- sites (zoals de app ze ziet)

export type SiteStatus = 'online' | 'offline' | 'stopped' | 'maintenance' | 'no-domain' | 'unknown';

export interface UptimeSummary {
  /** Procent bereikbaar, null als er nog geen metingen zijn. */
  h24: number | null;
  d7: number | null;
  d30: number | null;
}

export interface Site {
  id: number;
  name: string;
  kind: SiteKind;
  framework: Framework | null;
  domain: string | null;
  port: number | null;
  maintenance: boolean;
  stopped: boolean;
  protected: string[];
  status: SiteStatus;
  /** Laatste meting: antwoordtijd in ms. */
  responseMs: number | null;
  lastCheckAt: number | null;
  uptime: UptimeSummary;
  size: number | null;
  linked: boolean;
  path: string | null;
  containers: { name: string; state: ContainerState }[];
  createdAt: number;
  lastDeployAt: number | null;
  /** Iets wat je moet weten na koppelen of opslaan (bv. waarom het domein niet lukte). */
  notice?: { level: 'info' | 'error'; text: string };
}

export interface SiteCheck {
  t: number;
  ok: boolean;
  ms: number | null;
}

export interface Outage {
  from: number;
  to: number | null;
}

export interface SiteUptime {
  /** Per uur (24u), per 6 uur (7d) of per dag (30d): aandeel bereikbaar, null = geen meting. */
  buckets: { t: number; ok: number | null }[];
  outages: Outage[];
}

export const createSiteSchema = z.object({
  // app-… is voorbehouden aan de apps-winkel.
  name: siteNameSchema.refine((n) => !n.startsWith('app-'), 'Namen die met "app-" beginnen zijn voor de apps-winkel'),
  domain: domainSchema.nullish(),
  port: portSchema.nullish(),
});
export type CreateSiteInput = z.infer<typeof createSiteSchema>;

export const linkSiteSchema = createSiteSchema.extend({
  path: z.string().min(1).max(400),
});
export type LinkSiteInput = z.infer<typeof linkSiteSchema>;

export const updateSiteSchema = z.object({
  domain: domainSchema.nullable().optional(),
  port: portSchema.nullable().optional(),
  maintenance: z.boolean().optional(),
  protected: z.array(protectedPathSchema).max(30).optional(),
});
export type UpdateSiteInput = z.infer<typeof updateSiteSchema>;

export const siteActions = ['start', 'stop', 'restart', 'rebuild'] as const;
export type SiteAction = (typeof siteActions)[number];

export interface DomainCheck {
  domain: string;
  /** IP-adressen waar het domein naar wijst. */
  addresses: string[];
  dnsOk: boolean;
  httpsOk: boolean;
  httpStatus: number | null;
  /** Vervaldatum van het certificaat (ms), als https werkt. */
  certExpires: number | null;
  error: string | null;
}

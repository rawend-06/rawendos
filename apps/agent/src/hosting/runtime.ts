import type { ContainerAction, ContainerInfo, LogChunk } from '@rawendos/shared';
import type { Log } from './jobs';

/**
 * Alles wat Docker en Caddy raakt. Er zijn twee uitvoeringen:
 *  - DockerRuntime: de echte `docker`-opdrachten op de server
 *  - DemoRuntime: nagebootst, om op een laptop te ontwikkelen (alles heeft source 'demo')
 * Bestanden (uploaden, backups) gaan in beide gevallen echt naar schijf.
 */
export interface Runtime {
  readonly source: 'linux' | 'demo';
  containers(): Promise<ContainerInfo[]>;
  containerAction(name: string, action: ContainerAction): Promise<void>;
  containerLogs(name: string, opts: { since?: number; tail: number }): Promise<LogChunk>;

  /** docker compose in de map van een site. */
  compose(dir: string, args: ComposeCommand, log: Log): Promise<void>;
  composeLogs(dir: string, opts: { since?: number; tail: number }): Promise<LogChunk>;
  /** Compose-projectnaam (zoals docker compose die zelf kiest uit de mapnaam). */
  composeProject(dir: string): string;

  /** npm install + npm run build, in een tijdelijke Node-container. */
  build(dir: string, log: Log): Promise<void>;

  reloadCaddy(log: Log): Promise<void>;
  /** Mappen van de server die de Caddy-container ziet. Null als dat niet te weten is. */
  caddyMounts(): Promise<Mount[] | null>;
  /** De Caddyfile zoals Caddy die leest, of null. */
  caddyConfig(): Promise<string | null>;
}

export interface Mount {
  source: string;
  target: string;
}

/** `purge` is `down` met de volumes (gegevens) erbij. */
export type ComposeCommand = 'up' | 'start' | 'stop' | 'restart' | 'down' | 'pull' | 'purge';

/** Zoals docker compose een projectnaam maakt van een mapnaam. */
export const projectName = (dirName: string) => dirName.toLowerCase().replace(/[^a-z0-9_-]/g, '');

/** "Up 3 hours (healthy)" en dergelijke laten we zoals Docker ze geeft; de staat zelf normaliseren we. */
export const normalizeState = (state: string): ContainerInfo['state'] => {
  const s = state.toLowerCase();
  return (['running', 'exited', 'paused', 'restarting', 'created', 'dead', 'removing'] as const).find((x) => x === s) ?? 'exited';
};

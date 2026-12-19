import os from 'node:os';
import path from 'node:path';

export interface Config {
  env: 'development' | 'production' | 'test';
  host: string;
  port: number;
  /** Map voor de database en andere gegevens van het paneel. ':memory:' voor tests. */
  dataDir: string;
  /** Gebouwde frontend; alleen in productie geserveerd door de API. */
  webDist: string | null;
  /** Welke proxy's (bv. Caddy) het echte IP-adres mogen doorgeven. */
  trustProxy: boolean | string | string[];
  /** 'auto': beveiligde cookie via https, gewone cookie op het lokale http-adres. */
  cookieSecure: boolean | 'auto';
  /** Het adres van buitenaf (https). Passkeys en pushmeldingen horen daarbij. */
  publicUrl: string;
  /** Adres van de RawendOS-agent op de server; null = geen agent (bv. in tests). */
  agentUrl: string | null;
  agentToken: string;
  /** Tijdzone van de gebruiker(s): voor herinneringen, het avondoverzicht en .ics-bestanden. */
  timeZone: string;
  /** Waar gedeelde bestanden staan, en hoe groot ze mogen zijn (bytes). */
  shareDir: string;
  shareMaxFile: number;
  shareQuota: number;
}

function parseTrustProxy(value: string | undefined): Config['trustProxy'] {
  if (!value) return 'loopback';
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value.split(',').map((v) => v.trim()).filter(Boolean);
}

/** Alle instellingen komen uit RAWENDOS_*-omgevingsvariabelen (zie .env.example). */
export function loadConfig(overrides: Partial<Config> = {}): Config {
  const env = (process.env.NODE_ENV as Config['env']) || 'development';
  const production = env === 'production';
  const dataDir = overrides.dataDir ?? path.resolve(process.env.RAWENDOS_DATA_DIR ?? 'data');
  const mb = (value: string | undefined, fallback: number) => (Number(value) > 0 ? Number(value) : fallback) * 1024 * 1024;
  return {
    env,
    host: process.env.RAWENDOS_HOST ?? '0.0.0.0',
    port: Number(process.env.RAWENDOS_PORT ?? 4000),
    dataDir,
    webDist: production ? path.resolve(process.env.RAWENDOS_WEB_DIST ?? '../web/dist') : null,
    trustProxy: parseTrustProxy(process.env.RAWENDOS_TRUST_PROXY),
    cookieSecure: process.env.RAWENDOS_COOKIE_SECURE ? process.env.RAWENDOS_COOKIE_SECURE === 'true' : 'auto',
    publicUrl: new URL(process.env.RAWENDOS_PUBLIC_URL ?? `http://localhost:${production ? (process.env.RAWENDOS_PORT ?? 4000) : 5173}`).origin,
    agentUrl: env === 'test' ? null : (process.env.RAWENDOS_AGENT_URL ?? 'http://127.0.0.1:4100'),
    agentToken: process.env.RAWENDOS_AGENT_TOKEN ?? (production ? '' : 'dev-agent-token'),
    timeZone: process.env.RAWENDOS_TZ ?? 'Europe/Brussels',
    shareDir: dataDir === ':memory:' ? path.join(os.tmpdir(), `rawendos-shares-${process.pid}`) : path.join(dataDir, 'shares'),
    shareMaxFile: mb(process.env.RAWENDOS_SHARE_MAX_MB, 2048),
    shareQuota: mb(process.env.RAWENDOS_SHARE_QUOTA_MB, 10_240),
    ...overrides,
  };
}

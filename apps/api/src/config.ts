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
  cookieSecure: boolean;
  /** Adres van de RawendOS-agent op de server; null = geen agent (bv. in tests). */
  agentUrl: string | null;
  agentToken: string;
  /** Tijdzone van de gebruiker(s): voor herinneringen, het avondoverzicht en .ics-bestanden. */
  timeZone: string;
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
  return {
    env,
    host: process.env.RAWENDOS_HOST ?? '0.0.0.0',
    port: Number(process.env.RAWENDOS_PORT ?? 4000),
    dataDir: path.resolve(process.env.RAWENDOS_DATA_DIR ?? 'data'),
    webDist: production ? path.resolve(process.env.RAWENDOS_WEB_DIST ?? '../web/dist') : null,
    trustProxy: parseTrustProxy(process.env.RAWENDOS_TRUST_PROXY),
    cookieSecure: process.env.RAWENDOS_COOKIE_SECURE ? process.env.RAWENDOS_COOKIE_SECURE === 'true' : production,
    agentUrl: env === 'test' ? null : (process.env.RAWENDOS_AGENT_URL ?? 'http://127.0.0.1:4100'),
    agentToken: process.env.RAWENDOS_AGENT_TOKEN ?? (production ? '' : 'dev-agent-token'),
    timeZone: process.env.RAWENDOS_TZ ?? 'Europe/Brussels',
    ...overrides,
  };
}

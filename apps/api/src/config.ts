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
    ...overrides,
  };
}

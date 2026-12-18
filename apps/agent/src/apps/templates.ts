import type { AppId } from '@rawendos/shared';

/**
 * Docker compose per app. Alles wat je kan kiezen komt via het .env-bestand ernaast (${…}),
 * zodat er nooit iets van buiten letterlijk in de compose-tekst belandt.
 * Gegevens staan in Docker-volumes: zo blijven ze bewaard als je de app verwijdert.
 */

interface Template {
  compose: string;
  /** Mappen in de thuismap die er moeten zijn. */
  folders?: string[];
  /** Extra poorten op de server die vrij moeten zijn. */
  extraPorts?: number[];
}

const simple = (service: string, image: string, body: string[], volumes: string[] = []) =>
  ['services:', `  ${service}:`, `    image: ${image}`, '    restart: unless-stopped', ...body.map((l) => `    ${l}`), ...(volumes.length ? ['volumes:', ...volumes.map((v) => `  ${v}: {}`)] : []), ''].join('\n');

const tz = '  TZ: ${TZ}';
const port = (inner: number) => ['ports:', `  - "\${PORT}:${inner}"`];

export const templates: Record<AppId, Template> = {
  jellyfin: {
    compose: simple('jellyfin', 'jellyfin/jellyfin:latest', [...port(8096), 'environment:', tz, 'volumes:', '  - config:/config', '  - cache:/cache', '  - ${HOME_DIR}/media:/media:ro'], ['config', 'cache']),
    folders: ['media'],
  },
  vaultwarden: {
    compose: simple('vaultwarden', 'vaultwarden/server:latest', [...port(80), 'environment:', tz, '  SIGNUPS_ALLOWED: ${SIGNUPS}', '  DOMAIN: ${URL}', 'volumes:', '  - data:/data'], ['data']),
  },
  'uptime-kuma': {
    compose: simple('uptime-kuma', 'louislam/uptime-kuma:1', [...port(3001), 'environment:', tz, 'volumes:', '  - data:/app/data'], ['data']),
  },
  'home-assistant': {
    compose: simple('home-assistant', 'ghcr.io/home-assistant/home-assistant:stable', ['network_mode: host', 'environment:', tz, 'volumes:', '  - config:/config', '  - /etc/localtime:/etc/localtime:ro'], ['config']),
  },
  'pi-hole': {
    compose: simple(
      'pi-hole',
      'pihole/pihole:latest',
      ['ports:', '  - "53:53/tcp"', '  - "53:53/udp"', '  - "${PORT}:80/tcp"', 'environment:', tz, '  FTLCONF_webserver_api_password: ${PASSWORD}', '  FTLCONF_dns_listeningMode: all', 'volumes:', '  - config:/etc/pihole', 'cap_add:', '  - SYS_NICE'],
      ['config'],
    ),
    extraPorts: [53],
  },
  openspeedtest: { compose: simple('openspeedtest', 'openspeedtest/latest', port(3000)) },
  nextcloud: {
    compose: `services:
  nextcloud:
    image: nextcloud:stable
    restart: unless-stopped
    depends_on:
      - db
    ports:
      - "\${PORT}:80"
    environment:
      TZ: \${TZ}
      POSTGRES_HOST: db
      POSTGRES_DB: nextcloud
      POSTGRES_USER: nextcloud
      POSTGRES_PASSWORD: \${DB_PASSWORD}
      NEXTCLOUD_ADMIN_USER: admin
      NEXTCLOUD_ADMIN_PASSWORD: \${ADMIN_PASSWORD}
      NEXTCLOUD_TRUSTED_DOMAINS: \${TRUSTED}
      TRUSTED_PROXIES: 172.16.0.0/12
    volumes:
      - data:/var/www/html
  db:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_DB: nextcloud
      POSTGRES_USER: nextcloud
      POSTGRES_PASSWORD: \${DB_PASSWORD}
    volumes:
      - db:/var/lib/postgresql/data
volumes:
  data: {}
  db: {}
`,
  },
  syncthing: {
    compose: simple('syncthing', 'syncthing/syncthing:latest', ['ports:', '  - "${PORT}:8384"', '  - "22000:22000/tcp"', '  - "22000:22000/udp"', '  - "21027:21027/udp"', 'environment:', tz, '  PUID: ${PUID}', '  PGID: ${PGID}', 'volumes:', '  - config:/var/syncthing', '  - ${HOME_DIR}/sync:/sync'], ['config']),
    folders: ['sync'],
    extraPorts: [22000],
  },
  vscode: {
    compose: simple('vscode', 'codercom/code-server:latest', [...port(8080), 'user: "${PUID}:${PGID}"', 'environment:', tz, '  PASSWORD: ${PASSWORD}', '  HOME: /home/coder', 'volumes:', '  - ${APP_DIR}/home:/home/coder', '  - ${SITES_DIR}:/home/coder/sites']),
  },
  postgresql: {
    compose: simple('postgresql', 'postgres:17', ['ports:', '  - "${BIND}:${PORT}:5432"', 'environment:', tz, '  POSTGRES_PASSWORD: ${PASSWORD}', 'volumes:', '  - data:/var/lib/postgresql/data'], ['data']),
  },
  mariadb: {
    compose: simple('mariadb', 'mariadb:11', ['ports:', '  - "${BIND}:${PORT}:3306"', 'environment:', tz, '  MARIADB_ROOT_PASSWORD: ${PASSWORD}', 'volumes:', '  - data:/var/lib/mysql'], ['data']),
  },
  minecraft: {
    compose: simple('minecraft', 'itzg/minecraft-server:latest', [...port(25565), 'environment:', tz, '  EULA: "${EULA}"', '  TYPE: PAPER', '  MEMORY: ${MEMORY}', '  DIFFICULTY: ${DIFFICULTY}', 'volumes:', '  - data:/data', 'stop_grace_period: 60s'], ['data']),
  },
};

/** .env-bestand: waarden tussen enkele aanhalingstekens worden door docker compose letterlijk genomen. */
export function renderEnv(values: Record<string, string>): string {
  return (
    Object.entries(values)
      .map(([k, v]) => {
        if (!/^[A-Z_]+$/.test(k) || /['\\\r\n]/.test(v)) throw new Error(`Ongeldige waarde voor ${k}`);
        return `${k}='${v}'`;
      })
      .join('\n') + '\n'
  );
}

export const parseEnv = (text: string): Record<string, string> => Object.fromEntries([...text.matchAll(/^([A-Z_]+)='(.*)'$/gm)].map((m) => [m[1]!, m[2]!]));

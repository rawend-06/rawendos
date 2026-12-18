import { z } from 'zod';
import { domainSchema, portSchema, type ContainerState } from './hosting';
import type { MetricsSource } from './metrics';

/** Apps-winkel: een vaste lijst apps die de agent als docker compose-project installeert. */

export const appIds = ['jellyfin', 'vaultwarden', 'uptime-kuma', 'home-assistant', 'pi-hole', 'openspeedtest', 'nextcloud', 'syncthing', 'vscode', 'postgresql', 'mariadb', 'minecraft'] as const;
export type AppId = (typeof appIds)[number];

export type AppCategory = 'media' | 'handig' | 'netwerk' | 'bestanden' | 'ontwikkelen' | 'spelen';
export const appCategoryLabel: Record<AppCategory, string> = { media: 'Media', handig: 'Handig', netwerk: 'Netwerk', bestanden: 'Bestanden', ontwikkelen: 'Ontwikkelen', spelen: 'Spelen' };

export interface AppField {
  key: string;
  label: string;
  type: 'password' | 'select' | 'switch';
  hint?: string;
  options?: { id: string; label: string }[];
  default?: string;
  /** Een schakelaar die aan moet staan (bv. voorwaarden aanvaarden). */
  required?: boolean;
}

export interface AppDef {
  id: AppId;
  name: string;
  tagline: string;
  description: string;
  category: AppCategory;
  /** Standaardpoort op de server; `fixedPort` als je die niet kan kiezen. */
  port: number;
  fixedPort?: boolean;
  /** Heeft de app een webpagina? */
  web: boolean;
  /** Begin van het pad van de webpagina. */
  path?: string;
  fields: AppField[];
  /** Goed om te weten vóór je installeert. */
  notes: string[];
  /** Hiermee herkent RawendOS een app die al op de server draait. */
  image: string;
  website: string;
}

const password = (key: string, label: string, hint?: string): AppField => ({ key, label, type: 'password', hint });

export const appCatalog: AppDef[] = [
  { id: 'jellyfin', name: 'Jellyfin', tagline: 'Films en series streamen', description: 'Je eigen filmbibliotheek op tv, gsm en laptop. Zet je films in de map "media" in je thuismap op de server.', category: 'media', port: 8096, web: true, fields: [], notes: ['De map ~/media wordt gemaakt als ze nog niet bestaat.'], image: 'jellyfin/jellyfin', website: 'https://jellyfin.org' },
  { id: 'vaultwarden', name: 'Vaultwarden', tagline: 'Wachtwoordkluis', description: 'Bewaar je wachtwoorden op je eigen server. Werkt met de Bitwarden-apps op gsm en laptop.', category: 'handig', port: 8081, web: true, fields: [{ key: 'SIGNUPS', label: 'Nieuwe accounts toelaten', type: 'switch', default: 'true', hint: 'Nodig om je eerste account te maken. Zet dit daarna uit via "Opnieuw instellen".' }], notes: ['Werkt enkel met https: vul dus een domein in.'], image: 'vaultwarden/server', website: 'https://github.com/dani-garcia/vaultwarden' },
  { id: 'uptime-kuma', name: 'Uptime Kuma', tagline: 'Diensten in de gaten houden', description: 'Controleert je sites en toestellen en stuurt een bericht als er iets uitvalt.', category: 'netwerk', port: 3001, web: true, fields: [], notes: [], image: 'louislam/uptime-kuma', website: 'https://uptime.kuma.pet' },
  { id: 'home-assistant', name: 'Home Assistant', tagline: 'Slim huis', description: 'Lampen, stekkers en sensoren van alle merken in één app.', category: 'handig', port: 8123, fixedPort: true, web: true, fields: [], notes: ['Gebruikt het netwerk van de server rechtstreeks, om je toestellen te vinden.'], image: 'home-assistant/home-assistant', website: 'https://www.home-assistant.io' },
  { id: 'pi-hole', name: 'Pi-hole', tagline: 'Reclame blokkeren', description: 'Houdt reclame en trackers tegen voor alle toestellen in je netwerk.', category: 'netwerk', port: 8053, web: true, path: '/admin', fields: [password('PASSWORD', 'Wachtwoord voor de webpagina')], notes: ['Gebruikt ook poort 53 (DNS). Op Ubuntu houdt systemd-resolved die soms bezet.', 'Stel daarna in je modem het adres van je server in als DNS.'], image: 'pihole/pihole', website: 'https://pi-hole.net' },
  { id: 'openspeedtest', name: 'OpenSpeedTest', tagline: 'Snelheid thuis meten', description: 'Meet hoe snel je wifi of kabel is tussen je toestel en de server.', category: 'netwerk', port: 3010, web: true, fields: [], notes: ['Verschijnt daarna ook bij Netwerk, onder Snelheid.'], image: 'openspeedtest/latest', website: 'https://openspeedtest.com' },
  { id: 'nextcloud', name: 'Nextcloud', tagline: 'Bestanden, agenda en contacten', description: 'Je eigen cloud, met apps voor gsm en laptop.', category: 'bestanden', port: 8082, web: true, fields: [password('ADMIN_PASSWORD', 'Wachtwoord voor "admin"')], notes: ['De eerste start duurt een paar minuten.'], image: 'nextcloud', website: 'https://nextcloud.com' },
  { id: 'syncthing', name: 'Syncthing', tagline: 'Mappen gelijk houden', description: 'Houdt mappen op je gsm, laptop en server automatisch gelijk.', category: 'bestanden', port: 8384, web: true, fields: [], notes: ['Stel bij de eerste start meteen een wachtwoord in.', 'Je bestanden komen in de map ~/sync.'], image: 'syncthing/syncthing', website: 'https://syncthing.net' },
  { id: 'vscode', name: 'VS Code', tagline: 'Programmeren in de browser', description: 'De editor VS Code (code-server) met de bestanden van je sites.', category: 'ontwikkelen', port: 8443, web: true, fields: [password('PASSWORD', 'Wachtwoord')], notes: ['Wie hier binnen kan, kan je sites aanpassen. Kies een sterk wachtwoord.'], image: 'codercom/code-server', website: 'https://github.com/coder/code-server' },
  { id: 'postgresql', name: 'PostgreSQL', tagline: 'Database', description: 'Betrouwbare database voor je eigen apps. Beheren doe je op de pagina Databases.', category: 'ontwikkelen', port: 5432, web: false, fields: [password('PASSWORD', 'Wachtwoord voor "postgres"'), { key: 'LAN', label: 'Bereikbaar in je netwerk', type: 'switch', default: 'false', hint: 'Uit: alleen programma’s op de server zelf.' }], notes: [], image: 'postgres', website: 'https://www.postgresql.org' },
  { id: 'mariadb', name: 'MariaDB', tagline: 'Database', description: 'Opvolger van MySQL, voor bv. WordPress. Beheren doe je op de pagina Databases.', category: 'ontwikkelen', port: 3306, web: false, fields: [password('PASSWORD', 'Wachtwoord voor "root"'), { key: 'LAN', label: 'Bereikbaar in je netwerk', type: 'switch', default: 'false', hint: 'Uit: alleen programma’s op de server zelf.' }], notes: [], image: 'mariadb', website: 'https://mariadb.org' },
  {
    id: 'minecraft', name: 'Minecraft', tagline: 'Eigen server', description: 'Een Java-server (Paper) voor jou en je vrienden.', category: 'spelen', port: 25565, web: false,
    fields: [
      { key: 'MEMORY', label: 'Geheugen', type: 'select', default: '2G', options: [{ id: '2G', label: '2 GB' }, { id: '4G', label: '4 GB' }, { id: '6G', label: '6 GB' }, { id: '8G', label: '8 GB' }] },
      { key: 'DIFFICULTY', label: 'Moeilijkheid', type: 'select', default: 'normal', options: [{ id: 'peaceful', label: 'Vredig' }, { id: 'easy', label: 'Makkelijk' }, { id: 'normal', label: 'Normaal' }, { id: 'hard', label: 'Moeilijk' }] },
      { key: 'EULA', label: 'Ik aanvaard de voorwaarden van Minecraft', type: 'switch', default: 'false', required: true, hint: 'Te lezen op minecraft.net/eula.' },
    ],
    notes: ['Vrienden buitenshuis? Stuur dan in je modem deze poort door naar de server.'], image: 'itzg/minecraft-server', website: 'https://www.minecraft.net',
  },
];

export const findApp = (id: string) => appCatalog.find((a) => a.id === id);

export const installAppSchema = z.object({
  port: portSchema,
  domain: domainSchema.nullable().default(null),
  values: z.record(z.string(), z.string().max(64)).default({}),
});
export type InstallAppInput = z.infer<typeof installAppSchema>;

/** Zonder $, aanhalingstekens, backslash en spaties: die zouden in een .env-bestand iets anders betekenen. */
export const APP_PASSWORD = /^[A-Za-z0-9!@#%^*()_+=.,:;~-]{8,64}$/;

/** Controleert de ingevulde velden; geeft de waarden (met standaard) of een foutmelding. */
export function checkAppValues(app: AppDef, values: Record<string, string>): { values: Record<string, string> } | { error: string } {
  const out: Record<string, string> = {};
  for (const f of app.fields) {
    const v = values[f.key] ?? f.default ?? '';
    if (f.type === 'password' && !APP_PASSWORD.test(v)) return { error: `${f.label}: 8 tot 64 tekens, zonder spaties, aanhalingstekens, $ of \\.` };
    if (f.type === 'select' && !f.options!.some((o) => o.id === v)) return { error: `${f.label}: kies iets uit de lijst.` };
    if (f.type === 'switch' && v !== 'true' && v !== 'false') return { error: `${f.label}: aan of uit?` };
    if (f.required && v !== 'true') return { error: `Zet "${f.label}" aan om verder te gaan.` };
    out[f.key] = v;
  }
  return { values: out };
}

export interface AppStatus {
  id: AppId;
  /** none = niet geïnstalleerd, external = draait al, maar niet door RawendOS geïnstalleerd. */
  state: 'none' | 'running' | 'stopped' | 'external';
  port: number | null;
  domain: string | null;
  containers: { name: string; state: ContainerState }[];
  installedAt: number | null;
  /** Is er nog gegevens van een vorige installatie? */
  hasData: boolean;
  busy: boolean;
}

export interface AppList {
  source: MetricsSource;
  /** Lokaal adres van de server, voor de knop "Openen". */
  host: string | null;
  apps: AppStatus[];
}

export const appActions = ['start', 'stop', 'restart', 'update'] as const;
export type AppAction = (typeof appActions)[number];

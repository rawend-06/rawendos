import {
  Bell,
  Boxes,
  CalendarDays,
  Database,
  FolderOpen,
  Globe,
  Hourglass,
  LayoutDashboard,
  ListChecks,
  MonitorSmartphone,
  MoonStar,
  Network,
  NotebookPen,
  Printer,
  Server,
  Settings,
  Share2,
  ShieldCheck,
  SquareTerminal,
  Store,
  Wallet,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useMemo } from 'react';
import type { Role } from '@rawendos/shared';
import type { Tone } from '@/components/ui/Tile';
import { useUser } from '@/features/auth/queries';

/** Menu voor de ingelogde gebruiker (beheerder ziet alles). */
export function useNav() {
  const { role } = useUser();
  return useMemo(() => navFor(role), [role]);
}

export interface NavItem {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  /** Sneltoets: `g` gevolgd door deze letter. */
  key: string;
  /** In welke fase van het bouwplan dit onderdeel gebouwd wordt. */
  phase: number;
  /** Korte uitleg, ook gebruikt op de pagina "komt eraan" en in de zoekfunctie. */
  description: string;
  features: string[];
  /** Alleen zichtbaar voor de beheerder. */
  admin?: boolean;
  /** Eigen kleur van het onderdeel (icoontegel). */
  tone: Tone;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const navGroups: NavGroup[] = [
  {
    label: 'Mijn dag',
    items: [
      {
        id: 'overview',
        tone: 'violet',
        label: 'Overzicht',
        path: '/',
        icon: LayoutDashboard,
        key: 'o',
        phase: 1,
        description: 'Je server live in het midden, met je sites en widgets eromheen.',
        features: ['Live serverstatus', 'Aanpasbare widgets', 'Meldingen', 'Directe acties'],
      },
      {
        id: 'agenda',
        tone: 'violet',
        label: 'Agenda',
        path: '/agenda',
        icon: CalendarDays,
        key: 'a',
        phase: 4,
        description: 'Afspraken, werkdiensten, feestdagen en gedeelde agenda’s.',
        features: ['Dag, 3 dagen, week, maand, jaar en lijst', 'Herhalende afspraken', 'Slepen en verlengen', '.ics importeren en exporteren', 'Abonnementen en alleen-lezen-links', 'Belgische feestdagen'],
      },
      {
        id: 'tomorrow',
        tone: 'violet',
        label: 'Morgen',
        path: '/morgen',
        icon: MoonStar,
        key: 'm',
        phase: 4,
        description: 'Leg morgen klaar: afspraken, taken, vertrektijd en meeneemlijst.',
        features: ['Wanneer vertrekken', 'Meeneemlijst afvinken', 'Afdrukken', 'Melding om 21:00'],
      },
      {
        id: 'tasks',
        tone: 'violet',
        label: 'Taken',
        path: '/taken',
        icon: ListChecks,
        key: 't',
        phase: 4,
        description: 'Takenlijsten, slimme lijsten en subtaken.',
        features: ['Datum, tijd en herhalen', 'Herinneringen', 'Prioriteit en labels', 'Subtaken'],
      },
      {
        id: 'notes',
        tone: 'violet',
        label: 'Notities',
        path: '/notities',
        icon: NotebookPen,
        key: 'n',
        phase: 4,
        description: 'Notities en lijstjes met opmaak, mappen en kleuren.',
        features: ['Koppen, vet en lijsten', 'Afvinklijstjes', 'Vastpinnen en mappen', 'Downloaden als .md'],
      },
      {
        id: 'countdowns',
        tone: 'violet',
        label: 'Aftellen',
        path: '/aftellen',
        icon: Hourglass,
        key: 'f',
        phase: 4,
        description: 'Aftellen naar een datum, ook op je Overzicht.',
        features: ['Aftellen naar een datum', 'Tonen op het Overzicht'],
      },
      {
        id: 'expenses',
        tone: 'violet',
        label: 'Uitgaven',
        path: '/uitgaven',
        icon: Wallet,
        key: 'u',
        phase: 4,
        description: 'Maandbudget, categorieën en vaste uitgaven.',
        features: ['Maandbudget', 'Vaste uitgaven', 'Grafiek over 6 maanden', 'CSV-export'],
      },
      {
        id: 'share',
        tone: 'violet',
        label: 'Delen',
        path: '/delen',
        icon: Share2,
        key: 'l',
        phase: 6,
        description: 'Klembord en bestanden delen tussen gsm en laptop.',
        features: ['Gedeeld klembord', 'Bestanden delen via link', 'Link verlengen of stoppen', 'Delen vanaf iPhone en Android'],
      },
    ],
  },
  {
    label: 'Server',
    items: [
      {
        id: 'server',
        tone: 'blue',
        admin: true,
        label: 'Server',
        path: '/server',
        icon: Server,
        key: 's',
        phase: 1,
        description: 'Processor, geheugen, temperatuur, schijven en processen.',
        features: ['Grafieken 5 min tot 7 dagen', 'Schijven en partities', 'Live processen', 'Onderhoud en updates'],
      },
      {
        id: 'websites',
        tone: 'blue',
        admin: true,
        label: 'Websites',
        path: '/websites',
        icon: Globe,
        key: 'w',
        phase: 2,
        description: 'Sites online zetten, bijwerken, terugzetten en bewaken.',
        features: ['Uploaden als map of .zip', 'Automatisch bouwen', 'Domein met HTTPS', 'Backups en terugzetten', 'Bereikbaarheid en bezoekers'],
      },
      {
        id: 'containers',
        tone: 'blue',
        admin: true,
        label: 'Containers',
        path: '/containers',
        icon: Boxes,
        key: 'c',
        phase: 2,
        description: 'Alles wat in Docker draait, met live gebruik en logs.',
        features: ['Status, CPU en geheugen', 'Starten, stoppen, herstarten', 'Logs filteren en kopiëren'],
      },
      {
        id: 'files',
        tone: 'blue',
        admin: true,
        label: 'Bestanden',
        path: '/bestanden',
        icon: FolderOpen,
        key: 'b',
        phase: 3,
        description: 'Bestanden op je server bekijken, bewerken en beheren.',
        features: ['Uploaden en downloaden', 'Bewerken', 'Rechten aanpassen', 'Favorieten en prullenbak'],
      },
      {
        id: 'terminal',
        tone: 'blue',
        admin: true,
        label: 'Terminal',
        path: '/terminal',
        icon: SquareTerminal,
        key: 'x',
        phase: 3,
        description: 'Terminal op de server of in een container.',
        features: ['Meerdere tabbladen', 'Snelle commando’s', 'Extra toetsen op gsm', 'Sluit na 30 min inactiviteit'],
      },
      {
        id: 'databases',
        tone: 'blue',
        admin: true,
        label: 'Databases',
        path: '/databases',
        icon: Database,
        key: 'q',
        phase: 6,
        description: 'PostgreSQL, MariaDB en SQLite bekijken en bevragen.',
        features: ['Nieuwe database', 'SQL (standaard alleen lezen)', 'CSV-export', 'Backups'],
      },
      {
        id: 'apps',
        tone: 'blue',
        admin: true,
        label: 'Apps',
        path: '/apps',
        icon: Store,
        key: 'i',
        phase: 6,
        description: 'Apps-winkel: Jellyfin, Vaultwarden, Home Assistant en meer.',
        features: ['Installeren met 1 klik', 'Jellyfin, Nextcloud, Pi-hole', 'Uptime Kuma, Syncthing', 'Minecraft-server'],
      },
    ],
  },
  {
    label: 'Thuisnetwerk',
    items: [
      {
        id: 'network',
        tone: 'teal',
        admin: true,
        label: 'Netwerk',
        path: '/netwerk',
        icon: Network,
        key: 'k',
        phase: 5,
        description: 'Verkeer, snelheid, ping en diensten.',
        features: ['Verkeer nu, vandaag en deze maand', 'Snelheidstest', 'Ping en pakketverlies', 'Domeinen en poorten'],
      },
      {
        id: 'devices',
        tone: 'teal',
        admin: true,
        label: 'Apparaten',
        path: '/apparaten',
        icon: MonitorSmartphone,
        key: 'p',
        phase: 5,
        description: 'Toestellen in je netwerk en Wake-on-LAN.',
        features: ['Netwerk scannen', 'Melding bij nieuw toestel', 'Computer aanzetten'],
      },
      {
        id: 'firewall',
        tone: 'teal',
        admin: true,
        label: 'Firewall',
        path: '/firewall',
        icon: ShieldCheck,
        key: 'v',
        phase: 5,
        description: 'Regels, luisterende poorten en tegengehouden verkeer.',
        features: ['Aan- en uitzetten', 'Regels toevoegen', 'Wat luistert er', 'Wat werd tegengehouden'],
      },
      {
        id: 'energy',
        tone: 'teal',
        admin: true,
        label: 'Energie',
        path: '/energie',
        icon: Zap,
        key: 'e',
        phase: 5,
        description: 'Verbruik en kostprijs, per dag tot per jaar.',
        features: ['Verbruik en kosten', 'Grootste verbruikers', 'Shelly en Tasmota', 'Bespaartips'],
      },
      // Bewust zonder `admin`: elke gebruiker mag afdrukken (eigen wachtrij en geschiedenis).
      // Printer instellen en de printerdienst herstarten blijft alleen voor de beheerder (fase 6).
      {
        id: 'printer',
        tone: 'teal',
        label: 'Printer',
        path: '/printer',
        icon: Printer,
        key: 'r',
        phase: 6,
        description: 'Afdrukken, wachtrij, toner en instellingen.',
        features: ['PDF, foto’s en Office afdrukken', 'Afdrukvoorbeeld', 'Wachtrij en geschiedenis', 'Toner en papier'],
      },
    ],
  },
  {
    label: 'Systeem',
    items: [
      {
        id: 'notifications',
        tone: 'violet',
        label: 'Meldingen',
        path: '/meldingen',
        icon: Bell,
        key: 'j',
        phase: 1,
        description: 'Je meldingen lezen en opruimen. Per soort instellen en pushmeldingen via Instellingen.',
        features: ['Per soort aan of uit', 'Sites offline of terug online', 'Server te warm of schijf vol', 'Testmelding'],
      },
      {
        id: 'settings',
        tone: 'violet',
        label: 'Instellingen',
        path: '/instellingen',
        icon: Settings,
        key: ',',
        phase: 0,
        description: 'Account, beveiliging, gebruikers en thema.',
        features: ['Wachtwoord en 2FA', 'Ingelogde toestellen', 'Gebruikers en rollen', 'Thema'],
      },
    ],
  },
];

export const navItems: NavItem[] = navGroups.flatMap((g) => g.items);

export const findNavItem = (pathname: string) =>
  navItems.find((item) => (item.path === '/' ? pathname === '/' : pathname === item.path || pathname.startsWith(`${item.path}/`)));

/** Onderdelen in de onderbalk op gsm; de rest zit achter "Meer". */
export const mobilePrimaryFor = (role: Role) => (role === 'admin' ? ['overview', 'agenda', 'tasks', 'server'] : ['overview', 'agenda', 'tasks', 'notes']);

export const canSee = (item: NavItem, role: Role) => !item.admin || role === 'admin';

/** Menu zoals deze gebruiker het mag zien. */
export function navFor(role: Role) {
  const groups = navGroups.map((g) => ({ ...g, items: g.items.filter((i) => canSee(i, role)) })).filter((g) => g.items.length > 0);
  const items = groups.flatMap((g) => g.items);
  return { groups, items, mobilePrimary: mobilePrimaryFor(role) };
}

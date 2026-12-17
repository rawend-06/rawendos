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
        label: 'Energie',
        path: '/energie',
        icon: Zap,
        key: 'e',
        phase: 5,
        description: 'Verbruik en kostprijs, per dag tot per jaar.',
        features: ['Verbruik en kosten', 'Grootste verbruikers', 'Shelly en Tasmota', 'Bespaartips'],
      },
      {
        id: 'printer',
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
        label: 'Meldingen',
        path: '/meldingen',
        icon: Bell,
        key: 'j',
        phase: 7,
        description: 'Wat je wanneer te horen krijgt, op gsm en laptop.',
        features: ['Per soort aan of uit', 'Sites offline of terug online', 'Server te warm of schijf vol', 'Testmelding'],
      },
      {
        id: 'settings',
        label: 'Instellingen',
        path: '/instellingen',
        icon: Settings,
        key: ',',
        phase: 0,
        description: 'Account, beveiliging, toestellen en thema.',
        features: ['Wachtwoord en 2FA', 'Ingelogde toestellen', 'Thema'],
      },
    ],
  },
];

export const navItems: NavItem[] = navGroups.flatMap((g) => g.items);

export const findNavItem = (pathname: string) =>
  navItems.find((item) => (item.path === '/' ? pathname === '/' : pathname === item.path || pathname.startsWith(`${item.path}/`)));

/** Onderdelen in de onderbalk op gsm; de rest zit achter "Meer". */
export const mobilePrimary = ['overview', 'agenda', 'tasks', 'server'];

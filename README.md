# RawendOS

Persoonlijk serverpaneel en dagelijkse cockpit, bereikbaar op je eigen domein.

## Opbouw

```text
rawendos/
├─ apps/
│  ├─ web/        frontend: React 19, Vite, TanStack Router + Query, Tailwind 4, Motion (PWA)
│  │  ├─ brand/   bron van het logo (logo-mark.svg)
│  │  └─ src/
│  │     ├─ app/          router, menu, thema, sneltoetsen
│  │     ├─ components/   design system en layout
│  │     └─ features/     één map per onderdeel (auth, dashboard, settings, ...)
│  ├─ api/        backend: Fastify, SQLite (Drizzle), sessies, 2FA
│  │  └─ src/
│  │     ├─ auth/           inloggen, sessies, 2FA, blokkering, rollen
│  │     ├─ users/          gebruikersbeheer (alleen beheerder)
│  │     ├─ metrics/        live-stroom, geschiedenis, meldingen bij problemen
│  │     ├─ notifications/  meldingen per gebruiker, per soort en als pushmelding
│  │     ├─ dav/            agenda op gsm en laptop (CalDAV, app-wachtwoorden)
│  │     └─ db/             schema en migraties
│  └─ agent/      dienst op de server zelf: leest gegevens uit en voert een vaste lijst opdrachten uit
│     └─ src/
│        ├─ linux/  echte gegevens
│        └─ demo/   nagebootste gegevens, altijd gemarkeerd als demo
├─ packages/
│  └─ shared/     schema's en types die web en api delen
├─ deploy/        installeren en bijwerken op de server
└─ scripts/       hulpscripts (app-iconen maken)
```

## Rollen

| Rol | Wat mag die |
|---|---|
| Eigenaar | Het eerste account. Alles wat een beheerder mag, en als enige beheerders toevoegen of wijzigen |
| Beheerder | Alles: server, websites, containers, netwerk, gebruikers en alle persoonlijke onderdelen |
| Gebruiker | Alleen de persoonlijke onderdelen (agenda, taken, notities, aftellen, uitgaven, delen, printer). Ziet niets van de server |

Er is altijd precies één eigenaar. Gebruikers voeg je toe via Instellingen › Gebruikers.
De API controleert de rol bij elk verzoek; het verbergen in het menu is alleen gemak.

## Installeren op de server

Nodig: Ubuntu of Debian met systemd, en Caddy in Docker. Draai dit op de server als je gewone gebruiker:

```bash
git clone https://github.com/jouw-account/rawendos.git ~/rawendos
bash ~/rawendos/deploy/install.sh
```

Vervang `jouw-account` door de naam van je GitHub-account. Het script vraagt zelf naar je domein; dat komt enkel
in `/etc/rawendos` op je server terecht, nooit in de code.

Het script stelt een paar vragen en doet dan alles in een veilige volgorde:

1. RawendOS start, maar alleen op je thuisnetwerk (bv. `http://192.168.1.10:4000`).
2. Het script toont een adres met een **installatiecode**. Open dat thuis en maak je account: jij bent de eigenaar.
   Zonder die code lukt het niemand, ook niet op je eigen netwerk.
3. Pas als dat account bestaat, zet het script `https://paneel.example.com` open in Caddy.

Daarna werkt het overal, ook op je gsm buiten thuis. Stuur poort 4000 **niet** door in je router; enkel 80 en 443 (naar Caddy).
Nog eens draaien mag altijd: je gegevens en eigen aanpassingen blijven staan.

| Wat | Waar |
|---|---|
| Programma | `/opt/rawendos` (met een eigen Node.js; de vorige versie blijft bewaard) |
| Gegevens en kopieën van de database | `/var/lib/rawendos` |
| Instellingen | `/etc/rawendos` (eigen aanpassingen in `api.local.env` en `agent.local.env`) |
| Diensten | `rawendos` en `rawendos-agent` |
| Logs | `journalctl -u rawendos -u rawendos-agent -f` |

**Bijwerken:** Server › Onderhoud › RawendOS bijwerken, of `bash /opt/rawendos/current/deploy/update.sh`.
De nieuwe versie wordt eerst apart gebouwd. Start ze niet, dan komt de oude vanzelf terug.

**Buiten thuis nog iets?** Het domein moet naar je thuisadres wijzen (DuckDNS-updater), en werkt de oude
website nog, dan mag die blijven draaien tot je tevreden bent: ze zitten elkaar niet in de weg.

## Lokaal starten

Nodig: Node.js 22 of nieuwer.

```powershell
npm install
npm run dev
```

Dit start drie dingen: de agent, de API en de website. Op Windows en macOS draait de agent in
**demo-modus**: de cijfers zijn nagebootst en dat staat er ook bij ("Demo-gegevens"). Op de Linux-server
leest hij de echte gegevens uit.

Open daarna <http://localhost:5173>. De eerste keer maak je een account aan. Dat kan alleen vanaf
je eigen netwerk (of Tailscale), nooit via internet.

De lokale database staat in `apps/api/data/`. Wis die map om opnieuw te beginnen.

## Handige commando's

| Commando | Wat het doet |
|---|---|
| `npm run dev` | Agent, API en website samen starten, met automatisch herladen |
| `npm test` | Tests draaien |
| `npm run typecheck` | Typecontrole van alles |
| `npm run build` | Productieversie bouwen |
| `npm start` | Productieversie starten (`NODE_ENV=production`) |
| `npm run icons` | Favicon en app-iconen opnieuw maken uit `apps/web/brand/logo-mark.svg` |

Instellingen staan in `apps/api/.env.example` en `apps/agent/.env.example`.

## Beveiliging

- Wachtwoorden met Argon2id; sessies in een `httpOnly`-cookie, op de server enkel als hash bewaard.
- Tweestapsverificatie (TOTP) met 10 eenmalige herstelcodes.
- Na 5 foute pogingen wordt een IP-adres 15 minuten geblokkeerd.
- Inloggen met Face ID of vingerafdruk (passkeys); die telt als wachtwoord en tweede stap samen.
- Je gsm en laptop krijgen een eigen app-wachtwoord dat enkel de agenda opent.
- Pushmeldingen zijn versleuteld en stoppen als je dat toestel uitlogt.
- Wijzigingen van een andere website worden geweigerd (CSRF-bescherming) en een strikte CSP staat aan.
- Een nieuw wachtwoord logt alle andere toestellen uit.

## Bouwplan

| Fase | Inhoud | Status |
|---|---|---|
| 0 | Fundament: login met 2FA, logo, design system, layout, PWA | klaar |
| 1 | Live server: overzicht, widgets, serverpagina, grafieken, meldingen, rollen | klaar |
| 2 | Hosting: websites, containers, logs, domeinen, backups | klaar |
| 3 | Beheer: bestanden, terminal, onderhoud | klaar |
| 4 | Persoonlijke hub: agenda, morgen, taken, notities, aftellen, uitgaven en sparen, quick-add | klaar |
| 5 | Netwerk: netwerk, apparaten, Wake-on-LAN, firewall, energie | klaar |
| 6 | Uitbreidingen: databases, apps-winkel, printer, delen | klaar |
| 7 | Afwerking: meldingen, passkeys, gsm-synchronisatie, installatie op de server | klaar |

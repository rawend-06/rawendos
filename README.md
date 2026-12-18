# RawendOS

Persoonlijk serverpaneel en dagelijkse cockpit, bereikbaar op `paneel.example.com`.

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
│  │     ├─ notifications/  meldingen per gebruiker
│  │     └─ db/             schema en migraties
│  └─ agent/      dienst op de server zelf: leest gegevens uit en voert een vaste lijst opdrachten uit
│     └─ src/
│        ├─ linux/  echte gegevens
│        └─ demo/   nagebootste gegevens, altijd gemarkeerd als demo
├─ packages/
│  └─ shared/     schema's en types die web en api delen
└─ scripts/       hulpscripts (app-iconen maken)
```

Later komt er `deploy/` bij (Docker, Caddy, installatie op de server).

## Rollen

| Rol | Wat mag die |
|---|---|
| Beheerder | Alles: server, websites, containers, netwerk, gebruikers en alle persoonlijke onderdelen |
| Gebruiker | Alleen de persoonlijke onderdelen (agenda, taken, notities, aftellen, uitgaven, delen, printer). Ziet niets van de server |

Het eerste account is altijd beheerder. Gebruikers voeg je toe via Instellingen › Gebruikers.
De API controleert de rol bij elk verzoek; het verbergen in het menu is alleen gemak.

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
| 7 | Afwerking: meldingen, passkeys, gsm-synchronisatie, installatie op de server | |

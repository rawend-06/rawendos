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
│  └─ api/        backend: Fastify, SQLite (Drizzle), sessies, 2FA
│     └─ src/
│        ├─ auth/  inloggen, sessies, 2FA, blokkering
│        └─ db/    schema en migraties
├─ packages/
│  └─ shared/     schema's en types die web en api delen
└─ scripts/       hulpscripts (app-iconen maken)
```

Later komen er bij: `apps/agent` (de dienst op de server die systeemopdrachten uitvoert, met
echte data en een aparte, duidelijk gemarkeerde demo-laag) en `deploy/` (Docker, Caddy, installatie).

## Lokaal starten

Nodig: Node.js 22 of nieuwer.

```powershell
npm install
npm run dev
```

Open daarna <http://localhost:5173>. De eerste keer maak je een account aan. Dat kan alleen vanaf
je eigen netwerk (of Tailscale), nooit via internet.

De lokale database staat in `apps/api/data/`. Wis die map om opnieuw te beginnen.

## Handige commando's

| Commando | Wat het doet |
|---|---|
| `npm run dev` | API en website samen starten, met automatisch herladen |
| `npm test` | Tests draaien |
| `npm run typecheck` | Typecontrole van alles |
| `npm run build` | Productieversie bouwen |
| `npm start` | Productieversie starten (`NODE_ENV=production`) |
| `npm run icons` | Favicon en app-iconen opnieuw maken uit `apps/web/brand/logo-mark.svg` |

Instellingen van de API staan in `apps/api/.env.example`.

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
| 1 | Live server: overzicht, widgets, serverpagina, grafieken | |
| 2 | Hosting: websites, containers, logs, domeinen, backups | |
| 3 | Beheer: bestanden, terminal | |
| 4 | Persoonlijke hub: agenda, morgen, taken, notities, aftellen, uitgaven, quick-add | |
| 5 | Netwerk: netwerk, apparaten, Wake-on-LAN, firewall, energie | |
| 6 | Uitbreidingen: databases, apps-winkel, printer, delen | |
| 7 | Afwerking: meldingen, passkeys, gsm-synchronisatie, installatie op de server | |

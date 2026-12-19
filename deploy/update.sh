#!/usr/bin/env bash
# RawendOS bijwerken naar de nieuwste versie op GitHub. Gebeurt ook met de knop
# Server › Onderhoud › RawendOS bijwerken (die start de dienst rawendos-update).
#   bash /opt/rawendos/current/deploy/update.sh
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/lib.sh"

[ "$(id -u)" != 0 ] || die "Draai dit als je gewone gebruiker, niet als root."
[ -d "$APP_DIR/repo" ] || die "RawendOS staat hier nog niet. Draai eerst deploy/install.sh."
exec 9>"$APP_DIR/update.lock"
flock -n 9 || die "Er loopt al een update."

PORT="$(sed -n 's/^RAWENDOS_PORT=//p' "$APP_DIR/install.conf")"
restart() { sudo -n /usr/bin/systemctl restart rawendos-agent.service rawendos.service; }

step "Nieuwste versie ophalen"
git -C "$APP_DIR/repo" fetch --quiet origin "$BRANCH"
old="$(running_commit)"
new="$(git -C "$APP_DIR/repo" rev-parse "origin/$BRANCH")"
if [ "$old" = "$new" ]; then ok "Je hebt al de nieuwste versie."; exit 0; fi

step "Versie ${new:0:7} bouwen (RawendOS blijft intussen gewoon draaien)"
build_release "$new"

step "Gegevens bewaren en overschakelen"
backup_database
activate "$new"
if restart && healthy "$PORT"; then
  prune_releases "$new" "$old"
  ok "RawendOS draait nu op versie ${new:0:7}."
  exit 0
fi

warn "De nieuwe versie start niet. Terug naar ${old:0:7}."
activate "$old"
restart
healthy "$PORT" || die "Ook de oude versie start niet. Kijk met: journalctl -u rawendos -n 50"
die "De update is teruggedraaid. Kijk met: journalctl -u rawendos -n 80"

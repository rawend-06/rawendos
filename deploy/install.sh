#!/usr/bin/env bash
# RawendOS installeren. Draai dit OP DE SERVER als je gewone gebruiker:
#   bash deploy/install.sh
#
# De volgorde is bewust: eerst draait RawendOS alleen thuis, dan maak jij het eigenaarsaccount,
# en pas daarna gaat het adres open voor internet. Nog eens draaien mag altijd.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/lib.sh"

# Dezelfde GitHub-repo als die waar je dit script uit haalde.
REPO_URL="${RAWENDOS_REPO:-$(git -C "$(dirname "$(readlink -f "$0")")" config --get remote.origin.url 2>/dev/null || true)}"
NODE_MAJOR=24
CONF="$APP_DIR/install.conf"
ETC=/etc/rawendos

ask() { local a; read -r -p "$1${2:+ [$2]}: " a </dev/tty; printf '%s' "${a:-${2:-}}"; }
yes() { local a; read -r -p "$1 [J/n]: " a </dev/tty; [[ ! "$a" =~ ^[nN] ]]; }
secret() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }
# Twaalf tekens zonder twijfelgevallen (geen 0/O of 1/I).
setup_code() { python3 -c 'import secrets; print("-".join("".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(4)) for _ in range(3)))'; }
conf() { [ -f "$CONF" ] && sed -n "s/^$1=//p" "$CONF" | head -1 || true; }
status_is() { curl -fsS --max-time 5 "http://127.0.0.1:$PORT/api/auth/status" 2>/dev/null | grep "\"setupRequired\":$1" >/dev/null; }

# ---------------------------------------------------------------- controles
[ "$(uname -s)" = Linux ] || die "Dit script is voor je Linux-server."
[ "$(id -u)" != 0 ] || die "Draai dit als je gewone gebruiker (bv. jan), niet als root."
command -v systemctl >/dev/null || die "Deze server gebruikt geen systemd."
need=()
for c in git curl tar xz python3 sudo; do command -v "$c" >/dev/null || need+=("$c"); done
[ ${#need[@]} = 0 ] || die "Er ontbreekt nog iets. Installeer het met: sudo apt install ${need[*]/#xz/xz-utils}"
case "$(uname -m)" in x86_64) ARCH=x64 ;; aarch64) ARCH=arm64 ;; *) die "Deze processor ($(uname -m)) wordt niet ondersteund." ;; esac
step "RawendOS installeren voor gebruiker $USER (je wachtwoord is nodig voor sudo)"
sudo -v

# ---------------------------------------------------------------- vragen
HOST_IP="$(ip route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1)"
PORT="$(conf RAWENDOS_PORT)"; first=""
if [ -z "$PORT" ]; then
  first=1
  while :; do
    PORT="$(ask 'Poort voor RawendOS' 4000)"
    [[ "$PORT" =~ ^[0-9]{2,5}$ ]] || { warn "Dat is geen poort."; continue; }
    ss -tlnH 2>/dev/null | awk '{print $4}' | grep -E "[:.]$PORT\$" >/dev/null && { warn "Poort $PORT is al in gebruik. Kies een andere."; continue; }
    break
  done
fi
while :; do
  DOMAIN="$(ask 'Adres voor buiten thuis' "$(conf DOMAIN)")"
  DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN%/}"; DOMAIN="${DOMAIN,,}"
  [[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] && break
  warn "Dat is geen geldig adres. Voorbeeld: paneel.example.com"
done
SITES_DIR="$(ask 'Map voor je websites' "$(conf SITES_DIR | grep . || echo "$HOME/sites")")"
[[ "$SITES_DIR" = /* ]] || die "Geef een volledig pad, bv. $HOME/sites"
mkdir -p "$SITES_DIR"

# ---------------------------------------------------------------- Caddy zoeken
SITES_SEEN=""; UPSTREAM=172.17.0.1; TRUST=loopback; CADDY=""; CADDYFILE_HOST=""; CADDY_SITES="$SITES_DIR"; SUBNETS=""
command -v docker >/dev/null || warn "Docker staat niet op deze server; websites en apps beheren werkt dan niet."
# sudo: je gebruiker zit misschien pas na deze installatie in de groep docker.
CADDY="$(sudo docker ps --format '{{.Names}} {{.Image}}' 2>/dev/null | awk 'tolower($2) ~ /caddy/ {print $1; exit}' || true)"
if [ -n "$CADDY" ]; then
  if [ "$(sudo docker inspect -f '{{.HostConfig.NetworkMode}}' "$CADDY")" = host ]; then
    UPSTREAM=127.0.0.1
  else
    UPSTREAM="$(sudo docker inspect -f '{{range .NetworkSettings.Networks}}{{.Gateway}}{{"\n"}}{{end}}' "$CADDY" | grep -m1 .)"
    for net in $(sudo docker inspect -f '{{range $n, $_ := .NetworkSettings.Networks}}{{$n}} {{end}}' "$CADDY"); do
      for s in $(sudo docker network inspect -f '{{range .IPAM.Config}}{{.Subnet}} {{end}}' "$net"); do SUBNETS="${SUBNETS:+$SUBNETS,}$s"; done
    done
    # Alleen Caddy mag zeggen van welk adres een bezoeker komt. Zonder dit lijkt iedereen van thuis te komen.
    TRUST="$SUBNETS"
  fi
  ok "Caddy gevonden: container $CADDY, netwerk ${SUBNETS:-host}"
  while IFS='|' read -r src dst; do
    [ -n "$src" ] || continue
    [ "$dst" = /etc/caddy/Caddyfile ] && CADDYFILE_HOST="$src"
    [ "$dst" = /etc/caddy ] && [ -z "$CADDYFILE_HOST" ] && CADDYFILE_HOST="$src/Caddyfile"
    case "$SITES_DIR/" in "${src%/}"/*) CADDY_SITES="${dst%/}${SITES_DIR#"${src%/}"}"; SITES_SEEN=1 ;; esac
  done < <(sudo docker inspect -f '{{range .Mounts}}{{if eq .Type "bind"}}{{.Source}}|{{.Destination}}{{"\n"}}{{end}}{{end}}' "$CADDY")
  [ -n "$SITES_SEEN" ] || warn "Caddy ziet de map $SITES_DIR niet. Gewone websites tonen werkt pas als je ze koppelt in de docker-compose van Caddy: $SITES_DIR:$SITES_DIR:ro"
  if [ -n "$CADDYFILE_HOST" ] && sudo test -f "$CADDYFILE_HOST"; then
    ok "Caddyfile: $CADDYFILE_HOST"
    if [ ! -w "$CADDYFILE_HOST" ]; then
      yes "Je gebruiker mag de Caddyfile niet aanpassen. Eigenaar veranderen naar $USER?" && sudo chown "$USER:" "$CADDYFILE_HOST" || CADDYFILE_HOST=""
    fi
  else
    CADDYFILE_HOST=""
  fi
  [ -n "$CADDYFILE_HOST" ] || warn "Ik kan je Caddyfile niet aanpassen; het adres voor buiten thuis moet je dan zelf toevoegen."
else
  UPSTREAM=127.0.0.1
  warn "Geen Caddy-container gevonden. RawendOS werkt thuis; het adres voor buiten thuis moet je zelf instellen."
fi

# ---------------------------------------------------------------- rechten voor de agent
RULES="$USER ALL=(root) NOPASSWD: /usr/bin/systemctl restart rawendos-agent.service rawendos.service, /usr/bin/systemctl start --no-block rawendos-update.service"
if yes "Mag RawendOS updates installeren, de firewall bedienen en de server herstarten (sudo zonder wachtwoord voor die opdrachten)?"; then
  RULES="$RULES
Defaults:$USER env_keep += \"DEBIAN_FRONTEND\"
$USER ALL=(root) NOPASSWD: /usr/bin/apt-get, /usr/bin/journalctl --vacuum-time=14d, /usr/bin/systemctl reboot, /usr/bin/systemctl restart cups, /usr/sbin/ufw, /usr/bin/ss -H -tulnp"
fi
tmp="$(mktemp)"
printf '# Gemaakt door deploy/install.sh van RawendOS\n%s\n' "$RULES" > "$tmp"
sudo visudo -cqf "$tmp" || die "De sudo-regels kloppen niet; er is niets veranderd."
sudo install -m 440 -o root -g root "$tmp" /etc/sudoers.d/rawendos
rm -f "$tmp"
for g in docker systemd-journal lpadmin; do getent group "$g" >/dev/null && sudo usermod -aG "$g" "$USER"; done
if ! command -v lpstat >/dev/null && yes "Ook de printeronderdelen installeren (CUPS en LibreOffice, ongeveer 600 MB)?"; then
  sudo apt-get update -qq && sudo apt-get install -y cups cups-ipp-utils poppler-utils libreoffice-nogui || warn "Dat lukte niet; printen kan je later nog toevoegen."
  getent group lpadmin >/dev/null && sudo usermod -aG lpadmin "$USER"
fi

# ---------------------------------------------------------------- Node.js en RawendOS zelf
sudo install -d -o "$USER" -g "$(id -gn)" "$APP_DIR" "$APP_DIR/releases"
if [ "$("$APP_DIR/node/bin/node" -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)" != "$NODE_MAJOR" ]; then
  step "Node.js $NODE_MAJOR ophalen van nodejs.org"
  tmp="$(mktemp -d)"
  base="https://nodejs.org/dist/latest-v$NODE_MAJOR.x"
  curl -fsS "$base/SHASUMS256.txt" -o "$tmp/sums"
  file="$(awk -v a="linux-$ARCH.tar.xz" 'index($2, a) {print $2; exit}' "$tmp/sums")"
  [ -n "$file" ] || die "Geen Node.js gevonden voor deze processor."
  curl -fS --progress-bar "$base/$file" -o "$tmp/$file"
  (cd "$tmp" && grep " $file\$" sums | sha256sum -c --quiet) || die "Het bestand van nodejs.org klopt niet met de controlesom."
  rm -rf "$APP_DIR/node"; mkdir "$APP_DIR/node"
  tar --no-same-owner -xJf "$tmp/$file" -C "$APP_DIR/node" --strip-components=1
  rm -rf "$tmp"
  ok "Node.js $("$APP_DIR/node/bin/node" -v)"
fi

step "RawendOS ophalen en bouwen (de eerste keer een paar minuten)"
[ -d "$APP_DIR/repo/.git" ] || [ -n "$REPO_URL" ] || die "Ik weet niet waar de code staat. Draai dit vanuit je git-clone."
[ -d "$APP_DIR/repo/.git" ] || git clone --quiet "$REPO_URL" "$APP_DIR/repo"
git -C "$APP_DIR/repo" fetch --quiet origin "$BRANCH"
old="$(running_commit)"
commit="$(git -C "$APP_DIR/repo" rev-parse "origin/$BRANCH")"
build_release "$commit"
backup_database
activate "$commit"

# ---------------------------------------------------------------- instellingen
TOKEN="$(sudo sed -n 's/^RAWENDOS_AGENT_TOKEN=//p' "$ETC/agent.env" 2>/dev/null || true)"
[ -n "$TOKEN" ] || TOKEN="$(secret)"
printf 'RAWENDOS_PORT=%s\nDOMAIN=%s\nSITES_DIR=%s\n' "$PORT" "$DOMAIN" "$SITES_DIR" > "$CONF"
sudo install -d -m 755 "$ETC"
sudo install -d -m 700 -o "$USER" -g "$(id -gn)" "$DATA_DIR"
# Alleen root kan deze bestanden lezen: de sleutel staat erin.
sudo install -m 600 /dev/stdin "$ETC/api.env" <<EOF
# Gemaakt door install.sh. Eigen aanpassingen zet je in api.local.env (die blijft staan).
NODE_ENV=production
RAWENDOS_HOST=0.0.0.0
RAWENDOS_PORT=$PORT
RAWENDOS_DATA_DIR=$DATA_DIR
RAWENDOS_PUBLIC_URL=https://$DOMAIN
RAWENDOS_TRUST_PROXY=$TRUST
RAWENDOS_AGENT_URL=http://127.0.0.1:4100
RAWENDOS_AGENT_TOKEN=$TOKEN
EOF
sudo install -m 600 /dev/stdin "$ETC/agent.env" <<EOF
# Gemaakt door install.sh. Eigen aanpassingen zet je in agent.local.env (die blijft staan).
NODE_ENV=production
RAWENDOS_AGENT_TOKEN=$TOKEN
RAWENDOS_APP_DIR=$APP_DIR
RAWENDOS_SITES_DIR=$SITES_DIR
RAWENDOS_FILE_ROOTS=$HOME$(case "$SITES_DIR/" in "$HOME"/*) ;; *) printf ',%s' "$SITES_DIR" ;; esac)
RAWENDOS_CADDY_CONTAINER=${CADDY:-caddy}
RAWENDOS_CADDY_INLINE=$CADDYFILE_HOST
RAWENDOS_CADDY_SITES_ROOT=$CADDY_SITES
RAWENDOS_UPSTREAM_HOST=$UPSTREAM
EOF

unit() { sudo install -m 644 /dev/stdin "/etc/systemd/system/$1"; }
unit rawendos-agent.service <<EOF
[Unit]
Description=RawendOS agent (leest en bedient deze server)
After=network-online.target docker.service
Wants=network-online.target

[Service]
User=$USER
WorkingDirectory=$APP_DIR/current/apps/agent
EnvironmentFile=$ETC/agent.env
EnvironmentFile=-$ETC/agent.local.env
ExecStart=$APP_DIR/node/bin/node dist/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
# Dit deel is bereikbaar van buitenaf en mag daarom enkel in zijn eigen gegevensmap schrijven.
unit rawendos.service <<EOF
[Unit]
Description=RawendOS
After=network-online.target rawendos-agent.service
Wants=network-online.target rawendos-agent.service

[Service]
User=$USER
WorkingDirectory=$APP_DIR/current/apps/api
EnvironmentFile=$ETC/api.env
EnvironmentFile=-$ETC/api.local.env
ExecStart=$APP_DIR/node/bin/node dist/index.js
Restart=always
RestartSec=3
UMask=0077
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ReadWritePaths=$DATA_DIR

[Install]
WantedBy=multi-user.target
EOF
unit rawendos-update.service <<EOF
[Unit]
Description=RawendOS bijwerken

[Service]
Type=oneshot
User=$USER
ExecStart=/bin/bash $APP_DIR/current/deploy/update.sh
TimeoutStartSec=30min
Nice=10
EOF

# ---------------------------------------------------------------- firewall
# Ook als de firewall nu uit staat: wie hem later aanzet, mag RawendOS niet buitensluiten.
if sudo sh -c 'command -v ufw' >/dev/null 2>&1; then
  LAN="$(ip -o -4 route show scope link | awk -v ip="$HOST_IP" '$0 ~ "src " ip {print $1; exit}')"
  for net in ${LAN:+$LAN} 100.64.0.0/10 ${SUBNETS//,/ }; do sudo ufw prepend allow from "$net" to any port "$PORT" proto tcp comment RawendOS >/dev/null; done
  ok "Firewall: poort $PORT is open voor thuis, Tailscale en Caddy; niet voor internet"
fi

# ---------------------------------------------------------------- starten
# De code zorgt dat niemand anders op je netwerk je voor kan zijn bij het eerste account.
[ -f "$DATA_DIR/rawendos.db" ] || setup_code > "$DATA_DIR/setup-code"
step "Starten"
sudo systemctl daemon-reload
sudo systemctl enable --quiet rawendos-agent.service rawendos.service
sudo systemctl restart rawendos-agent.service rawendos.service
healthy "$PORT" || die "RawendOS start niet. Kijk met: journalctl -u rawendos -u rawendos-agent -n 50"
prune_releases "$commit" "$old"
ok "RawendOS draait"

if status_is true; then
  CODE="$(cat "$DATA_DIR/setup-code" 2>/dev/null || true)"
  echo
  echo "  Maak nu je eigenaarsaccount, op een toestel thuis:"
  echo
  echo "      http://$HOST_IP:$PORT/setup${CODE:+#$CODE}"
  [ -z "$CODE" ] || { echo; echo "  Installatiecode: $CODE"; }
  echo
  echo "  Het adres voor buiten thuis blijft dicht tot dat gebeurd is. Ik wacht hier."
  echo "  (Stoppen mag met Ctrl+C; draai install.sh later gewoon opnieuw.)"
  until status_is false; do sleep 3; done
  ok "Je account bestaat. Er kan nu niemand anders nog eigenaar worden."
fi

# ---------------------------------------------------------------- open voor buiten thuis
if [ -n "$CADDYFILE_HOST" ]; then
  if sed '/^# >>> RawendOS/,/^# <<< RawendOS/d' "$CADDYFILE_HOST" | grep -E "(^|[[:space:],/])${DOMAIN//./\\.}([[:space:],{:]|\$)" >/dev/null; then
    warn "$DOMAIN staat al in je Caddyfile. Haal dat stuk eerst weg en draai dit script dan opnieuw."
  else
    step "https://$DOMAIN openzetten in Caddy"
    reply="$(mktemp)"
    for _ in $(seq 1 20); do
      # De sleutel gaat via de standaardinvoer, zodat hij niet in de proceslijst staat.
      code="$(curl -sS -o "$reply" -w '%{http_code}' -K - 2>/dev/null <<EOF || true
url = "http://127.0.0.1:4100/v1/panel/publish"
header = "Authorization: Bearer $TOKEN"
header = "Content-Type: application/json"
data = "{\"domain\":\"$DOMAIN\",\"port\":$PORT}"
EOF
)"
      [ "$code" = 000 ] || break
      sleep 1
    done
    answer="$(cat "$reply")"; rm -f "$reply"
    if [ "$code" = 200 ]; then
      ok "Caddy kent het adres. Je oude Caddyfile staat bewaard in ~/.rawendos/"
      for _ in $(seq 1 30); do
        curl -fsS --max-time 5 "https://$DOMAIN/api/health" >/dev/null 2>&1 && { open=1; break; }
        sleep 3
      done
      if [ -n "${open:-}" ]; then ok "https://$DOMAIN werkt"; else
        warn "https://$DOMAIN antwoordt nog niet vanaf de server zelf. Dat kan aan je router liggen; probeer het op je gsm zonder wifi."
        warn "Werkt het daar ook niet? Kijk of $DOMAIN naar je thuisadres wijst en of poort 80 en 443 naar deze server gaan."
      fi
    else
      warn "Caddy wilde het adres niet laden; er is niets veranderd. Antwoord: ${answer:-geen}"
    fi
  fi
elif [ -z "$CADDYFILE_HOST" ]; then
  echo; echo "  Zet dit zelf in je Caddyfile en herlaad Caddy:"
  printf '\n      %s {\n          reverse_proxy %s:%s {\n              flush_interval -1\n          }\n      }\n' "$DOMAIN" "$UPSTREAM" "$PORT"
fi

echo
ok "Klaar!"
echo "  Thuis:         http://$HOST_IP:$PORT"
echo "  Overal:        https://$DOMAIN"
echo "  Bijwerken:     Server › Onderhoud › RawendOS bijwerken"
echo "  Logs:          journalctl -u rawendos -u rawendos-agent -f"
echo "  Poort $PORT stuur je NIET door in je router; buiten thuis ga je altijd via https."

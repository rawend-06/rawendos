# Gedeeld door install.sh en update.sh; niet zelf starten.
#
# /opt/rawendos/
#   node/               eigen Node.js, los van wat er op de server staat
#   repo/               kopie van GitHub
#   releases/<commit>/  gebouwde versies
#   current             wijst naar de versie die draait

APP_DIR="${RAWENDOS_APP_DIR:-/opt/rawendos}"
DATA_DIR="${RAWENDOS_DATA_DIR:-/var/lib/rawendos}"
BRANCH="${RAWENDOS_BRANCH:-main}"

step() { printf '\033[36m==>\033[0m %s\n' "$*"; }
ok()   { printf '\033[32m OK\033[0m %s\n' "$*"; }
warn() { printf '\033[33m !!\033[0m %s\n' "$*"; }
die()  { printf '\033[31m XX\033[0m %s\n' "$*" >&2; exit 1; }

# Bouwt een versie in haar eigen map. Wat nu draait blijft onaangeroerd tot alles klaar is.
build_release() {
  local commit="$1" dest="$APP_DIR/releases/$1"
  [ -f "$dest/COMMIT" ] && return 0
  rm -rf "$dest"
  mkdir -p "$dest"
  git -C "$APP_DIR/repo" archive "$commit" | tar --no-same-owner -x -C "$dest"
  (
    cd "$dest"
    # Anders slaat npm de bouwhulpmiddelen over.
    unset NODE_ENV
    export PATH="$APP_DIR/node/bin:$PATH" npm_config_update_notifier=false npm_config_progress=false
    # Geen scripts van pakketten: alles wat we nodig hebben is kant-en-klaar meegeleverd.
    npm ci --ignore-scripts --no-audit --no-fund
    npm run build
    npm prune --omit=dev --ignore-scripts --no-audit --no-fund
  )
  # Pas als laatste: zonder dit bestand telt de versie als onvolledig.
  echo "$commit" > "$dest/COMMIT"
}

# Laat "current" in één beweging naar een andere versie wijzen.
activate() {
  ln -sfn "$APP_DIR/releases/$1" "$APP_DIR/current.new"
  mv -Tf "$APP_DIR/current.new" "$APP_DIR/current"
}

running_commit() { cat "$APP_DIR/current/COMMIT" 2>/dev/null || true; }

# Antwoordt RawendOS op deze poort, en is het de versie die we verwachten?
healthy() {
  local port="$1" i
  for i in $(seq 1 45); do
    curl -fsS --max-time 3 "http://127.0.0.1:$port/api/health" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

# Kopie van de database, ook als RawendOS intussen draait. De laatste vijf blijven bewaard.
backup_database() {
  local db="$DATA_DIR/rawendos.db" dir="$DATA_DIR/backups"
  [ -f "$db" ] && [ -d "$APP_DIR/current/apps/api" ] || return 0
  mkdir -p "$dir"
  (
    cd "$APP_DIR/current/apps/api"
    "$APP_DIR/node/bin/node" --input-type=module -e '
      import Database from "better-sqlite3";
      const db = new Database(process.argv[1], { fileMustExist: true });
      await db.backup(process.argv[2]);
      db.close();
    ' "$db" "$dir/rawendos-$(date +%Y%m%d-%H%M%S).db"
  )
  find "$dir" -name 'rawendos-*.db' -type f | sort -r | tail -n +6 | xargs -r -d '\n' rm -f
}

# Bewaart de draaiende versie en de vorige; de rest mag weg.
prune_releases() {
  local keep="$1" previous="$2" dir name
  for dir in "$APP_DIR"/releases/*/; do
    name="$(basename "$dir")"
    [ "$name" = "$keep" ] || [ "$name" = "$previous" ] || rm -rf "$dir"
  done
}

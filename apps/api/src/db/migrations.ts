import type Database from 'better-sqlite3';

/**
 * Elke migratie draait precies één keer, in volgorde. Voeg alleen nieuwe items
 * achteraan toe en wijzig nooit een bestaande: zo blijft een database op de
 * server altijd veilig bij te werken.
 */
const migrations: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    totp_secret TEXT,
    totp_enabled INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    persistent INTEGER NOT NULL DEFAULT 1,
    user_agent TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE recovery_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at INTEGER
  );
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // 2: fase 1 - rollen, metingen, meldingen, indeling van widgets
  `
  ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';
  -- Het eerste (bestaande) account wordt beheerder.
  UPDATE users SET role = 'admin' WHERE id = (SELECT MIN(id) FROM users);
  CREATE TABLE metrics_minute (
    t INTEGER PRIMARY KEY,
    cpu REAL NOT NULL,
    mem REAL NOT NULL,
    temp REAL,
    rx REAL NOT NULL,
    tx REAL NOT NULL,
    read REAL NOT NULL,
    write REAL NOT NULL
  );
  CREATE TABLE notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    level TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    read_at INTEGER
  );
  CREATE INDEX notifications_user ON notifications(user_id, created_at);
  CREATE TABLE user_layouts (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
  );
  `,
  // 3: fase 2 - websites en hun bereikbaarheid
  `
  CREATE TABLE sites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL DEFAULT 'static',
    framework TEXT,
    domain TEXT UNIQUE,
    port INTEGER,
    maintenance INTEGER NOT NULL DEFAULT 0,
    stopped INTEGER NOT NULL DEFAULT 0,
    protected TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    last_deploy_at INTEGER
  );
  CREATE TABLE site_checks (
    site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    t INTEGER NOT NULL,
    ok INTEGER NOT NULL,
    ms INTEGER,
    PRIMARY KEY (site_id, t)
  );
  `,
  // 4: fase 3 - voorkeuren per gebruiker (favoriete mappen, snelle commando's, ...)
  `
  CREATE TABLE user_prefs (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
  );
  `,
];

export function migrate(sqlite: Database.Database): void {
  const current = sqlite.pragma('user_version', { simple: true }) as number;
  for (let version = current; version < migrations.length; version++) {
    sqlite.transaction(() => {
      sqlite.exec(migrations[version]!);
      sqlite.pragma(`user_version = ${version + 1}`);
    })();
  }
}

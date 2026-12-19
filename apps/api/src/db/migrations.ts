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
  // 5: fase 4 - persoonlijke hub. Datums staan als klokwaarde ("2026-12-17T09:30"), zie shared/time.ts.
  `
  CREATE TABLE calendars (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'local',
    url TEXT,
    last_sync_at INTEGER,
    sync_error TEXT,
    share_token TEXT UNIQUE,
    share_mode TEXT,
    visible INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE events (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
    uid TEXT NOT NULL,
    title TEXT NOT NULL,
    all_day INTEGER NOT NULL,
    start TEXT NOT NULL,
    end TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    travel_minutes INTEGER,
    reminders TEXT NOT NULL DEFAULT '[]',
    bring TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    attendees TEXT NOT NULL DEFAULT '[]',
    labels TEXT NOT NULL DEFAULT '[]',
    color TEXT,
    status TEXT NOT NULL DEFAULT 'confirmed',
    busy INTEGER NOT NULL DEFAULT 1,
    rrule TEXT,
    exdates TEXT NOT NULL DEFAULT '[]',
    parent_id TEXT REFERENCES events(id) ON DELETE CASCADE,
    original_start TEXT,
    kind TEXT NOT NULL DEFAULT 'event',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  );
  CREATE INDEX events_user_start ON events(user_id, start);
  CREATE INDEX events_calendar ON events(calendar_id);
  CREATE INDEX events_parent ON events(parent_id);
  CREATE TABLE task_lists (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    list_id INTEGER REFERENCES task_lists(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    due_date TEXT,
    due_time TEXT,
    repeat TEXT,
    remind_at TEXT,
    reminded INTEGER NOT NULL DEFAULT 0,
    important INTEGER NOT NULL DEFAULT 0,
    priority INTEGER NOT NULL DEFAULT 0,
    labels TEXT NOT NULL DEFAULT '[]',
    done_at INTEGER,
    sort REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  );
  CREATE INDEX tasks_user ON tasks(user_id, done_at);
  CREATE TABLE note_folders (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE notes (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    folder_id INTEGER REFERENCES note_folders(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    color TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER
  );
  CREATE TABLE countdowns (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    date TEXT NOT NULL,
    time TEXT,
    color TEXT NOT NULL,
    emoji TEXT NOT NULL DEFAULT '',
    show_on_dashboard INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
  );
  CREATE TABLE expense_categories (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    budget INTEGER,
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE fixed_expenses (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id INTEGER REFERENCES expense_categories(id) ON DELETE SET NULL,
    amount INTEGER NOT NULL,
    description TEXT NOT NULL,
    day INTEGER NOT NULL,
    start_month TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE expenses (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id INTEGER REFERENCES expense_categories(id) ON DELETE SET NULL,
    amount INTEGER NOT NULL,
    date TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    fixed_id TEXT REFERENCES fixed_expenses(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
  );
  CREATE INDEX expenses_user_date ON expenses(user_id, date);
  CREATE UNIQUE INDEX expenses_fixed_month ON expenses(fixed_id, substr(date, 1, 7)) WHERE fixed_id IS NOT NULL;
  CREATE TABLE savings_pots (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    icon TEXT NOT NULL,
    color TEXT NOT NULL,
    goal INTEGER,
    sort INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE savings_moves (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pot_id INTEGER NOT NULL REFERENCES savings_pots(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL,
    date TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    transfer_id TEXT,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
  );
  CREATE INDEX savings_moves_pot ON savings_moves(pot_id, date);
  CREATE TABLE day_items (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    items TEXT NOT NULL,
    PRIMARY KEY (user_id, date)
  );
  CREATE TABLE clips (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE reminder_log (
    key TEXT PRIMARY KEY,
    at INTEGER NOT NULL
  );
  CREATE TABLE geocache (
    query TEXT PRIMARY KEY,
    lat REAL,
    lon REAL,
    label TEXT,
    at INTEGER NOT NULL
  );
  `,

  // 6: thuisnetwerk, toestellen en energie (fase 5)
  `
  CREATE TABLE app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE traffic_days (
    day TEXT PRIMARY KEY,
    rx INTEGER NOT NULL,
    tx INTEGER NOT NULL
  );
  CREATE TABLE ping_samples (
    t INTEGER PRIMARY KEY,
    gateway REAL,
    internet REAL,
    loss REAL NOT NULL
  );
  CREATE TABLE speedtests (
    id INTEGER PRIMARY KEY,
    t INTEGER NOT NULL,
    down REAL NOT NULL,
    up REAL NOT NULL,
    ping REAL NOT NULL,
    source TEXT NOT NULL
  );
  CREATE TABLE devices (
    mac TEXT PRIMARY KEY,
    ip TEXT,
    hostname TEXT,
    vendor TEXT,
    name TEXT,
    kind TEXT NOT NULL DEFAULT 'other',
    wol INTEGER NOT NULL DEFAULT 0,
    is_new INTEGER NOT NULL DEFAULT 0,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER
  );
  CREATE TABLE energy_meters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    host TEXT,
    watts REAL,
    max_watts REAL,
    hours_per_day REAL,
    active INTEGER NOT NULL DEFAULT 1
  );
  -- Per uur (lokale tijd, JJJJ-MM-DDTUU): verbruik en hoeveel seconden er gemeten is.
  CREATE TABLE energy_hours (
    meter_id INTEGER NOT NULL REFERENCES energy_meters(id) ON DELETE CASCADE,
    hour TEXT NOT NULL,
    wh REAL NOT NULL,
    seconds REAL NOT NULL,
    PRIMARY KEY (meter_id, hour)
  );
  CREATE INDEX energy_hours_hour ON energy_hours(hour);
  INSERT INTO energy_meters (name, kind, watts, max_watts) VALUES ('Server', 'estimate', 25, 90);
  `,
  // 7: fase 6 - delen en printer
  `
  CREATE INDEX clips_user ON clips(user_id, created_at);
  CREATE TABLE shares (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    token TEXT NOT NULL UNIQUE,
    expires_at INTEGER,
    stopped INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    downloads INTEGER NOT NULL DEFAULT 0,
    last_viewed_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX shares_user ON shares(user_id, created_at);
  -- Deelsleutels voor de iPhone-opdracht: alleen de sha256 wordt bewaard.
  CREATE TABLE share_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );
  -- Geen verwijzing naar users: zo blijft bekend welke bestanden op de agent nog weg moeten.
  CREATE TABLE print_files (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    pages INTEGER,
    size INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE print_jobs (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    file_id TEXT,
    name TEXT NOT NULL,
    options TEXT NOT NULL,
    pages INTEGER,
    spool_id TEXT NOT NULL,
    state TEXT NOT NULL,
    error TEXT,
    created_at INTEGER NOT NULL,
    finished_at INTEGER
  );
  CREATE INDEX print_jobs_user ON print_jobs(user_id, created_at);
  `,
  // 8: de beheerder kan het account van een gebruiker openen
  `
  ALTER TABLE sessions ADD COLUMN acting_as INTEGER REFERENCES users(id) ON DELETE SET NULL;
  `,
  // 9: de eigenaar, de oudste beheerder
  `
  ALTER TABLE users ADD COLUMN owner INTEGER NOT NULL DEFAULT 0;
  UPDATE users SET owner = 1 WHERE id = (SELECT MIN(id) FROM users WHERE role = 'admin');
  CREATE UNIQUE INDEX users_owner ON users(owner) WHERE owner = 1;
  `,
  // 10: fase 7 - pushmeldingen, passkeys en app-wachtwoorden voor de agenda
  `
  CREATE TABLE push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    label TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX push_user ON push_subscriptions(user_id);
  CREATE INDEX push_session ON push_subscriptions(session_id);
  -- Uitgelogd (hier of op afstand)? Dan ook geen meldingen meer. Een sessie die vanzelf verloopt telt niet.
  CREATE TRIGGER sessions_push AFTER DELETE ON sessions WHEN OLD.expires_at > CAST(strftime('%s', 'now') AS INTEGER) * 1000
  BEGIN DELETE FROM push_subscriptions WHERE session_id = OLD.id; END;
  CREATE TABLE passkeys (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    public_key BLOB NOT NULL,
    counter INTEGER NOT NULL,
    transports TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );
  CREATE INDEX passkeys_user ON passkeys(user_id);
  CREATE TABLE app_passwords (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );
  -- Hoe een gsm een afspraak noemt (<naam>.ics), als dat anders is dan haar uid.
  CREATE TABLE dav_names (
    calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    uid TEXT NOT NULL,
    PRIMARY KEY (calendar_id, name),
    UNIQUE (calendar_id, uid)
  );
  `,
  // 11: problemen die al gemeld zijn, zodat je er ook na een herstart maar één melding van krijgt
  `
  CREATE TABLE open_problems (
    key TEXT PRIMARY KEY,
    since INTEGER NOT NULL,
    seen INTEGER NOT NULL
  );
  `,
];

/** `target` is alleen voor tests: stoppen bij een oudere versie. */
export function migrate(sqlite: Database.Database, target = migrations.length): void {
  const current = sqlite.pragma('user_version', { simple: true }) as number;
  for (let version = current; version < target; version++) {
    sqlite.transaction(() => {
      sqlite.exec(migrations[version]!);
      sqlite.pragma(`user_version = ${version + 1}`);
    })();
  }
}

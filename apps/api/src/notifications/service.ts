import type Database from 'better-sqlite3';
import { notificationChoice, notificationGroup, notificationSettingsSchema, type AppNotification, type NotificationLevel } from '@rawendos/shared';
import type { PushService } from './push';

interface Row {
  id: number;
  user_id: number;
  kind: string;
  level: NotificationLevel;
  title: string;
  body: string;
  created_at: number;
  read_at: number | null;
}

const toNotification = (r: Row): AppNotification => ({
  id: r.id,
  kind: r.kind,
  level: r.level,
  title: r.title,
  body: r.body,
  createdAt: r.created_at,
  readAt: r.read_at,
});

export interface NotificationInput {
  kind: string;
  level: NotificationLevel;
  title: string;
  body?: string;
}

type Listener = (userId: number, n: AppNotification) => void;

/** Meldingen, per gebruiker. Servermeldingen gaan alleen naar beheerders. */
export class NotificationService {
  private listeners = new Set<Listener>();

  constructor(
    private readonly sqlite: Database.Database,
    private readonly adminIds: () => number[],
    private readonly push: PushService | null = null,
  ) {}

  /** Wat deze gebruiker koos voor dit soort melding. */
  private choice(userId: number, kind: string) {
    const group = notificationGroup(kind);
    if (!group) return { app: true, push: true };
    const row = this.sqlite.prepare("SELECT value FROM user_prefs WHERE user_id = ? AND key = 'notifications.settings'").get(userId) as { value: string } | undefined;
    const parsed = row ? notificationSettingsSchema.safeParse(JSON.parse(row.value)) : null;
    return notificationChoice(parsed?.success ? parsed.data : null, group.id);
  }

  subscribe(listener: Listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Geeft null als de gebruiker dit soort meldingen heeft uitgezet. */
  create(userId: number, input: NotificationInput): AppNotification | null {
    const choice = this.choice(userId, input.kind);
    if (!choice.app) return null;
    const row = this.sqlite
      .prepare('INSERT INTO notifications (user_id, kind, level, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *')
      .get(userId, input.kind, input.level, input.title, input.body ?? '', Date.now()) as Row;
    // Per gebruiker maximaal 500 meldingen bewaren.
    this.sqlite
      .prepare('DELETE FROM notifications WHERE user_id = ? AND id NOT IN (SELECT id FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 500)')
      .run(userId, userId);
    const notification = toNotification(row);
    for (const l of this.listeners) l(userId, notification);
    if (choice.push) void this.push?.notify(userId, notification, this.unread(userId));
    return notification;
  }

  /**
   * Stuurt een melding naar elke beheerder. Staat dezelfde melding er de laatste
   * 12 uur nog ongelezen (bv. na een herstart van RawendOS), dan niet nog eens.
   */
  notifyAdmins(input: NotificationInput) {
    const duplicate = this.sqlite.prepare('SELECT 1 FROM notifications WHERE user_id = ? AND kind = ? AND title = ? AND read_at IS NULL AND created_at > ? LIMIT 1');
    const since = Date.now() - 12 * 3600_000;
    for (const id of this.adminIds()) {
      if (duplicate.get(id, input.kind, input.title, since)) continue;
      this.create(id, input);
    }
  }

  list(userId: number, limit = 100): { items: AppNotification[]; unread: number } {
    const items = (
      this.sqlite.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(userId, limit) as Row[]
    ).map(toNotification);
    return { items, unread: this.unread(userId) };
  }

  unread(userId: number) {
    return (this.sqlite.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(userId) as { n: number }).n;
  }

  markRead(userId: number, id: number) {
    return this.sqlite.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL').run(Date.now(), id, userId).changes;
  }

  markAllRead(userId: number) {
    this.sqlite.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(Date.now(), userId);
  }

  remove(userId: number, id: number) {
    return this.sqlite.prepare('DELETE FROM notifications WHERE id = ? AND user_id = ?').run(id, userId).changes;
  }

  clear(userId: number) {
    this.sqlite.prepare('DELETE FROM notifications WHERE user_id = ?').run(userId);
  }
}

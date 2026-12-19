import type Database from 'better-sqlite3';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import { notificationGroup, type AppNotification, type PushDevice, type PushSubscriptionInput } from '@rawendos/shared';

interface Row {
  id: number;
  user_id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string;
  created_at: number;
}

export interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag: string;
  unread: number;
}

/** Verstuurt één bericht; gooit een fout met `statusCode` als de pushdienst weigert. */
export type PushSender = (subscription: PushSubscriptionInput, message: PushMessage, vapid: { subject: string; publicKey: string; privateKey: string }, urgent: boolean) => Promise<unknown>;

const send: PushSender = (subscription, message, vapid, urgent) =>
  sendNotification(subscription, JSON.stringify(message), { vapidDetails: vapid, TTL: 12 * 3600, urgency: urgent ? 'high' : 'normal', timeout: 15_000 });

/**
 * Pushmeldingen op gsm en laptop, ook als RawendOS dicht is. Ze gaan via de dienst van de browser
 * (Apple, Google, Mozilla of Microsoft), versleuteld: die dienst kan de tekst niet lezen.
 */
export class PushService {
  private readonly vapid: { subject: string; publicKey: string; privateKey: string };

  constructor(
    private readonly sqlite: Database.Database,
    publicUrl: string,
    private readonly sender: PushSender = send,
  ) {
    const stored = sqlite.prepare("SELECT value FROM settings WHERE key = 'push.vapid'").get() as { value: string } | undefined;
    const keys = stored ? (JSON.parse(stored.value) as { publicKey: string; privateKey: string }) : generateVAPIDKeys();
    if (!stored) sqlite.prepare("INSERT INTO settings (key, value) VALUES ('push.vapid', ?)").run(JSON.stringify(keys));
    this.vapid = { subject: publicUrl, ...keys };
  }

  get publicKey() {
    return this.vapid.publicKey;
  }

  devices(userId: number): PushDevice[] {
    return this.sqlite.prepare('SELECT id, label, endpoint, created_at AS createdAt FROM push_subscriptions WHERE user_id = ? ORDER BY id').all(userId) as PushDevice[];
  }

  /** Een toestel hoort bij wie er het laatst meldingen op aanzette. */
  subscribe(userId: number, sessionId: string, label: string, s: PushSubscriptionInput) {
    this.sqlite
      .prepare(
        `INSERT INTO push_subscriptions (user_id, session_id, endpoint, p256dh, auth, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, session_id = excluded.session_id, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label, created_at = excluded.created_at`,
      )
      .run(userId, sessionId, s.endpoint, s.keys.p256dh, s.keys.auth, label, Date.now());
    // Een oude browser die nooit meer terugkomt ruimt zichzelf op (410); dit is enkel een bovengrens.
    this.sqlite.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 20)').run(userId, userId);
  }

  remove(userId: number, id: number) {
    return this.sqlite.prepare('DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
  }

  /** Naar alle toestellen van deze gebruiker. Geeft terug hoeveel er het bericht kregen. */
  async notify(userId: number, n: AppNotification, unread: number): Promise<number> {
    const rows = this.sqlite.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?').all(userId) as Row[];
    const message: PushMessage = { title: n.title, body: n.body, url: notificationGroup(n.kind)?.path ?? '/meldingen', tag: `melding-${n.id}`, unread };
    const urgent = n.level === 'danger' || n.kind === 'agenda' || n.kind === 'task' || n.kind === 'test';
    const results = await Promise.all(
      rows.map(async (r) => {
        try {
          await this.sender({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, message, this.vapid, urgent);
          return true;
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          // De app is van dat toestel gehaald, of de toestemming is ingetrokken.
          if (status === 404 || status === 410) this.sqlite.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(r.id);
          else console.error(`Pushmelding naar ${r.label} mislukt:`, status ?? (error as Error).message);
          return false;
        }
      }),
    );
    return results.filter(Boolean).length;
  }
}

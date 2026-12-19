import { and, count, eq, gt, isNull, lt, max, ne } from 'drizzle-orm';
import type { ManagedUser, PublicUser, Role, SessionInfo } from '@rawendos/shared';
import type { Db } from '../db/client';
import { appPasswords, passkeys, recoveryCodes, sessions, users, type UserRow } from '../db/schema';
import { generateRecoveryCode, normalizeRecoveryCode, randomToken, sha256 } from './crypto';
import { deviceLabel } from './device-label';

const DAY = 24 * 60 * 60_000;
export const PERSISTENT_TTL = 30 * DAY;
export const SHORT_TTL = 12 * 60 * 60_000;
/** Hoe vaak "laatst gezien" bijgewerkt wordt; voorkomt een schrijfactie bij elk verzoek. */
const TOUCH_INTERVAL = 60_000;

export const toPublicUser = (u: UserRow): PublicUser => ({
  id: u.id,
  username: u.username,
  displayName: u.displayName,
  role: u.role,
  owner: u.owner,
  twoFactorEnabled: u.totpEnabled,
});

export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  hasUsers(): boolean {
    return this.db.select({ id: users.id }).from(users).limit(1).get() !== undefined;
  }

  hasPasskeys(): boolean {
    return this.db.select({ id: passkeys.id }).from(passkeys).limit(1).get() !== undefined;
  }

  /** Alles waarmee je zonder wachtwoord binnen kan: sessies, passkeys en app-wachtwoorden. */
  revokeAccess(userId: number) {
    this.deleteAllSessions(userId);
    this.db.delete(passkeys).where(eq(passkeys.userId, userId)).run();
    this.db.delete(appPasswords).where(eq(appPasswords.userId, userId)).run();
  }

  findUserByName(username: string): UserRow | undefined {
    // COLLATE NOCASE op de kolom zorgt dat hoofdletters niet uitmaken.
    return this.db.select().from(users).where(eq(users.username, username)).get();
  }

  findUser(id: number): UserRow | undefined {
    return this.db.select().from(users).where(eq(users.id, id)).get();
  }

  createUser(input: { username: string; displayName: string; passwordHash: string; role: Role; owner?: boolean }): UserRow {
    return this.db
      .insert(users)
      .values({ ...input, createdAt: this.now() })
      .returning()
      .get();
  }

  updateUser(id: number, patch: Partial<Pick<UserRow, 'displayName' | 'passwordHash' | 'totpSecret' | 'totpEnabled' | 'role'>>) {
    this.db.update(users).set(patch).where(eq(users.id, id)).run();
  }

  deleteUser(id: number) {
    this.db.delete(users).where(eq(users.id, id)).run();
  }

  adminIds(): number[] {
    return this.db.select({ id: users.id }).from(users).where(eq(users.role, 'admin')).all().map((r) => r.id);
  }

  listUsers(): ManagedUser[] {
    const now = this.now();
    const activity = new Map(
      this.db
        .select({ userId: sessions.userId, lastSeenAt: max(sessions.lastSeenAt), count: count() })
        .from(sessions)
        .where(gt(sessions.expiresAt, now))
        .groupBy(sessions.userId)
        .all()
        .map((r) => [r.userId, r]),
    );
    return this.db
      .select()
      .from(users)
      .orderBy(users.createdAt)
      .all()
      .map((u) => ({
        ...toPublicUser(u),
        createdAt: u.createdAt,
        lastSeenAt: activity.get(u.id)?.lastSeenAt ?? null,
        sessions: activity.get(u.id)?.count ?? 0,
      }));
  }

  deleteAllSessions(userId: number) {
    this.db.delete(sessions).where(eq(sessions.userId, userId)).run();
  }

  // ---------------------------------------------------------------- sessies

  createSession(userId: number, meta: { userAgent: string; ip: string; persistent: boolean }) {
    const token = randomToken();
    const now = this.now();
    this.db
      .insert(sessions)
      .values({
        id: sha256(token),
        userId,
        createdAt: now,
        lastSeenAt: now,
        expiresAt: now + (meta.persistent ? PERSISTENT_TTL : SHORT_TTL),
        persistent: meta.persistent,
        userAgent: meta.userAgent.slice(0, 400),
        ip: meta.ip,
      })
      .run();
    return { token, sessionId: sha256(token) };
  }

  /** Zoekt de sessie bij een cookie-token en verlengt ze bij gebruik. */
  resolveSession(token: string, ip: string) {
    const id = sha256(token);
    const now = this.now();
    const row = this.db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.id, id), gt(sessions.expiresAt, now)))
      .get();
    if (!row) return null;
    if (now - row.session.lastSeenAt > TOUCH_INTERVAL) {
      const ttl = row.session.persistent ? PERSISTENT_TTL : SHORT_TTL;
      this.db
        .update(sessions)
        .set({ lastSeenAt: now, expiresAt: now + ttl, ip })
        .where(eq(sessions.id, id))
        .run();
    }
    // Heeft de beheerder een account geopend? Elke keer opnieuw nakijken: is die geen beheerder
    // meer, of is de ander geen gewone gebruiker meer, dan geldt gewoon het eigen account.
    const opened = row.session.actingAs !== null && row.user.role === 'admin' ? this.findUser(row.session.actingAs) : undefined;
    if (opened?.role === 'user') return { sessionId: id, user: opened, actor: row.user };
    return { sessionId: id, user: row.user, actor: null };
  }

  /** Opent een ander account in deze sessie; null = terug naar het eigen account. */
  setActingAs(sessionId: string, userId: number | null) {
    this.db.update(sessions).set({ actingAs: userId }).where(eq(sessions.id, sessionId)).run();
  }

  deleteSession(id: string) {
    this.db.delete(sessions).where(eq(sessions.id, id)).run();
  }

  deleteOtherSessions(userId: number, keepId: string) {
    this.db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), ne(sessions.id, keepId)))
      .run();
  }

  deleteUserSession(userId: number, id: string): boolean {
    const result = this.db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), eq(sessions.id, id)))
      .run();
    return result.changes > 0;
  }

  listSessions(userId: number, currentId: string): SessionInfo[] {
    return this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, userId), gt(sessions.expiresAt, this.now())))
      .all()
      .map((s) => ({
        // De publieke id is een afgeleide: de echte sessie-id blijft geheim.
        id: publicSessionId(s.id),
        label: deviceLabel(s.userAgent),
        ip: s.ip,
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
        current: s.id === currentId,
      }))
      .sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt - a.lastSeenAt);
  }

  /** Zoekt de echte sessie-id bij een publieke id (alleen voor deze gebruiker). */
  findSessionByPublicId(userId: number, publicId: string): string | null {
    const rows = this.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, userId)).all();
    return rows.find((r) => publicSessionId(r.id) === publicId)?.id ?? null;
  }

  pruneExpiredSessions() {
    this.db.delete(sessions).where(lt(sessions.expiresAt, this.now())).run();
  }

  // ---------------------------------------------------------------- herstelcodes

  replaceRecoveryCodes(userId: number): string[] {
    const codes = Array.from({ length: 10 }, generateRecoveryCode);
    this.db.transaction((tx) => {
      tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId)).run();
      for (const code of codes) {
        tx.insert(recoveryCodes).values({ userId, codeHash: sha256(normalizeRecoveryCode(code)) }).run();
      }
    });
    return codes;
  }

  /** Gebruikt een herstelcode (eenmalig). */
  consumeRecoveryCode(userId: number, code: string): boolean {
    const hash = sha256(normalizeRecoveryCode(code));
    const result = this.db
      .update(recoveryCodes)
      .set({ usedAt: this.now() })
      .where(and(eq(recoveryCodes.userId, userId), eq(recoveryCodes.codeHash, hash), isNull(recoveryCodes.usedAt)))
      .run();
    return result.changes > 0;
  }

  clearRecoveryCodes(userId: number) {
    this.db.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId)).run();
  }
}

export const publicSessionId = (id: string) => sha256(`public:${id}`).slice(0, 24);

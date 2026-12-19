import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** Tijden worden overal als milliseconden sinds 1970 bewaard. */

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  totpSecret: text('totp_secret'),
  totpEnabled: integer('totp_enabled', { mode: 'boolean' }).notNull().default(false),
  /** 'admin' = beheerder, 'user' = gebruiker. */
  role: text('role', { enum: ['admin', 'user'] }).notNull().default('user'),
  /** Het eerste account; hoogstens één. */
  owner: integer('owner', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
});

export const sessions = sqliteTable('sessions', {
  /** sha256 van de cookie-token; de token zelf wordt nooit bewaard. */
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: integer('created_at').notNull(),
  lastSeenAt: integer('last_seen_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  /** "Ingelogd blijven": 30 dagen in plaats van 12 uur zonder activiteit. */
  persistent: integer('persistent', { mode: 'boolean' }).notNull().default(true),
  userAgent: text('user_agent').notNull().default(''),
  ip: text('ip').notNull().default(''),
  /** Het account dat de beheerder in deze sessie geopend heeft. */
  actingAs: integer('acting_as').references(() => users.id, { onDelete: 'set null' }),
});

export const recoveryCodes = sqliteTable('recovery_codes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  usedAt: integer('used_at'),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export type UserRow = typeof users.$inferSelect;

/** Verder enkel met gewone SQL gebruikt (auth/passkeys.ts en dav/passwords.ts). */
export const passkeys = sqliteTable('passkeys', {
  id: text('id').primaryKey(),
  userId: integer('user_id').notNull(),
});

export const appPasswords = sqliteTable('app_passwords', {
  id: integer('id').primaryKey(),
  userId: integer('user_id').notNull(),
});

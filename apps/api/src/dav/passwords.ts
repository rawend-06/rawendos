import { randomInt } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { AppPassword, CreatedAppPassword } from '@rawendos/shared';
import { sha256 } from '../auth/crypto';
import { conflict, notFound } from '../lib/http';

// Kleine letters en cijfers die je niet door elkaar haalt: je typt dit soms over op een gsm.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const normalize = (password: string) => password.toLowerCase().replace(/[^a-z0-9]/g, '');

/** App-wachtwoorden: alleen goed voor de agenda (CalDAV), niet om mee in te loggen. */
export class AppPasswords {
  constructor(private readonly sqlite: Database.Database) {}

  list(userId: number): AppPassword[] {
    return this.sqlite.prepare('SELECT id, name, created_at AS createdAt, last_used_at AS lastUsedAt FROM app_passwords WHERE user_id = ? ORDER BY id').all(userId) as AppPassword[];
  }

  create(userId: number, name: string): CreatedAppPassword {
    if (this.list(userId).length >= 10) throw conflict('Je hebt al 10 app-wachtwoorden. Wis er eerst een.');
    // 20 willekeurige tekens (bijna 100 bits): niet te raden, dus een snelle hash volstaat.
    const raw = Array.from({ length: 20 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    const { lastInsertRowid } = this.sqlite.prepare('INSERT INTO app_passwords (user_id, name, hash, created_at) VALUES (?, ?, ?, ?)').run(userId, name, sha256(raw), Date.now());
    return { ...this.list(userId).find((p) => p.id === Number(lastInsertRowid))!, password: raw.match(/.{5}/g)!.join('-') };
  }

  remove(userId: number, id: number) {
    if (!this.sqlite.prepare('DELETE FROM app_passwords WHERE id = ? AND user_id = ?').run(id, userId).changes) throw notFound('Dit app-wachtwoord bestaat niet meer.');
  }

  /** De gebruiker bij deze naam en dit app-wachtwoord, of null. */
  check(username: string, password: string): { id: number; displayName: string } | null {
    const row = this.sqlite
      .prepare('SELECT p.id AS key, p.last_used_at AS used, u.id, u.display_name AS displayName FROM app_passwords p JOIN users u ON u.id = p.user_id WHERE p.hash = ? AND u.username = ?')
      .get(sha256(normalize(password)), username) as { key: number; used: number | null; id: number; displayName: string } | undefined;
    if (!row) return null;
    // Een gsm vraagt vaak na; één keer per minuut bijhouden is genoeg.
    if ((row.used ?? 0) < Date.now() - 60_000) this.sqlite.prepare('UPDATE app_passwords SET last_used_at = ? WHERE id = ?').run(Date.now(), row.key);
    return { id: row.id, displayName: row.displayName };
  }
}

import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { passkeyLoginSchema, passkeyRegisterSchema, type ConfirmStatus, type LoginResult, type PasskeyInfo, type PasskeyList } from '@rawendos/shared';
import type { Config } from '../config';
import { badRequest, conflict, notFound, parse, tooMany, unauthorized } from '../lib/http';
import type { ConfirmStore } from './confirm';
import { randomToken } from './crypto';
import { LoginLimiter } from './limiter';
import { setSessionCookie } from './plugin';
import { toPublicUser, type AuthService } from './service';

interface Row {
  id: string;
  user_id: number;
  name: string;
  public_key: Buffer;
  counter: number;
  transports: string;
  created_at: number;
  last_used_at: number | null;
}

const TTL = 5 * 60_000;
const limit = { rateLimit: { max: 20, timeWindow: '1 minute' } };

/**
 * Inloggen met Face ID, vingerafdruk of de pincode van je toestel (passkeys). De sleutel blijft op
 * het toestel; wij bewaren alleen het publieke deel. Het toestel controleert zelf wie je bent, dus
 * een passkey telt als wachtwoord én tweede stap samen.
 */
export function passkeyRoutes(app: FastifyInstance, deps: { config: Config; service: AuthService; confirm: ConfirmStore; sqlite: Database.Database }) {
  const { config, service, confirm, sqlite } = deps;
  const origin = config.publicUrl;
  const rpID = new URL(origin).hostname;
  const limiter = new LoginLimiter(10);
  /** Uitdagingen bij inloggen (ticket) en bij toevoegen (sessie); elk één keer bruikbaar. */
  const challenges = new Map<string, { challenge: string; expiresAt: number }>();

  const remember = (key: string, challenge: string) => {
    const now = Date.now();
    for (const [k, c] of challenges) if (c.expiresAt < now) challenges.delete(k);
    challenges.set(key, { challenge, expiresAt: now + TTL });
  };
  const take = (key: string) => {
    const found = challenges.get(key);
    challenges.delete(key);
    if (!found || found.expiresAt < Date.now()) throw badRequest('Dat duurde te lang. Probeer opnieuw.');
    return found.challenge;
  };

  const rows = (userId: number) => sqlite.prepare('SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at').all(userId) as Row[];
  const info = (r: Row): PasskeyInfo => ({ id: r.id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at });

  /** Controleert een antwoord van de browser; geeft de passkey terug, of null als het niet klopt. */
  const check = async (ticket: string, response: AuthenticationResponseJSON): Promise<Row | null> => {
    const expectedChallenge = take(`login:${ticket}`);
    const row = sqlite.prepare('SELECT * FROM passkeys WHERE id = ?').get(response.id) as Row | undefined;
    if (!row) return null;
    try {
      const { verified, authenticationInfo } = await verifyAuthenticationResponse({
        response,
        expectedChallenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: row.counter, transports: JSON.parse(row.transports) as AuthenticatorTransport[] },
      });
      if (!verified) return null;
      sqlite.prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?').run(authenticationInfo.newCounter, Date.now(), row.id);
      return row;
    } catch {
      return null;
    }
  };

  const assertNotLocked = (ip: string) => {
    const seconds = limiter.lockedFor(ip);
    if (seconds > 0) throw tooMany(`Te veel foute pogingen. Probeer opnieuw over ${Math.ceil(seconds / 60)} minuten.`);
  };

  // ---------------------------------------------------------------- inloggen en bevestigen

  app.post('/api/auth/passkey/options', { config: { public: true, ...limit } }, async () => {
    // Geen lijst met sleutels: het toestel kiest zelf, en wij verklappen niet wie er een account heeft.
    const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
    const ticket = randomToken(24);
    remember(`login:${ticket}`, options.challenge);
    return { ticket, options };
  });

  app.post('/api/auth/passkey/login', { config: { public: true, ...limit } }, async (req, reply): Promise<LoginResult> => {
    assertNotLocked(req.ip);
    const input = parse(passkeyLoginSchema, req.body);
    const row = await check(input.ticket, input.response as unknown as AuthenticationResponseJSON);
    const user = row && service.findUser(row.user_id);
    if (!user) {
      limiter.fail(req.ip);
      throw unauthorized('Deze passkey kent RawendOS niet. Log in met je wachtwoord.');
    }
    limiter.succeed(req.ip);
    const { token } = service.createSession(user.id, { userAgent: req.headers['user-agent'] ?? '', ip: req.ip, persistent: input.remember });
    setSessionCookie(req, reply, config, token, input.remember);
    return { status: 'ok', user: toPublicUser(user) };
  });

  /** In plaats van je wachtwoord bij gevoelige acties (terminal, herstarten, ...). */
  app.post('/api/auth/confirm/passkey', { config: limit }, async (req): Promise<ConfirmStatus> => {
    const auth = req.auth!;
    const input = parse(passkeyLoginSchema, req.body);
    const row = await check(input.ticket, input.response as unknown as AuthenticationResponseJSON);
    if (row?.user_id !== auth.user.id) throw badRequest('Deze passkey hoort niet bij jouw account.');
    confirm.confirm(auth.sessionId);
    return { confirmedUntil: confirm.confirmedUntil(auth.sessionId), twoFactor: auth.user.totpEnabled };
  });

  // ---------------------------------------------------------------- beheren

  app.get('/api/auth/passkeys', async (req): Promise<PasskeyList> => ({ origin, items: rows(req.auth!.user.id).map(info) }));

  app.post('/api/auth/passkeys/options', { config: limit }, async (req) => {
    confirm.require(req);
    const { user, sessionId } = req.auth!;
    const existing = rows(user.id);
    if (existing.length >= 10) throw conflict('Je hebt al 10 passkeys. Verwijder er eerst een.');
    const options = await generateRegistrationOptions({
      rpName: 'RawendOS',
      rpID,
      userName: user.username,
      userDisplayName: user.displayName,
      userID: new TextEncoder().encode(`rawendos-${user.id}`),
      attestationType: 'none',
      excludeCredentials: existing.map((r) => ({ id: r.id, transports: JSON.parse(r.transports) as AuthenticatorTransport[] })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    remember(`register:${sessionId}`, options.challenge);
    return options;
  });

  app.post('/api/auth/passkeys', { config: limit }, async (req) => {
    confirm.require(req);
    const { user, sessionId } = req.auth!;
    const input = parse(passkeyRegisterSchema, req.body);
    const expectedChallenge = take(`register:${sessionId}`);
    const result = await verifyRegistrationResponse({
      response: input.response as unknown as RegistrationResponseJSON,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    }).catch(() => null);
    if (!result?.verified || !result.registrationInfo) throw badRequest('Je toestel gaf geen geldige passkey. Probeer opnieuw.');
    const { credential } = result.registrationInfo;
    if (sqlite.prepare('SELECT 1 FROM passkeys WHERE id = ?').get(credential.id)) throw conflict('Deze passkey staat er al in.');
    sqlite
      .prepare('INSERT INTO passkeys (id, user_id, name, public_key, counter, transports, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(credential.id, user.id, input.name, Buffer.from(credential.publicKey), credential.counter, JSON.stringify(credential.transports ?? []), Date.now());
    return info(sqlite.prepare('SELECT * FROM passkeys WHERE id = ?').get(credential.id) as Row);
  });

  app.delete<{ Params: { id: string } }>('/api/auth/passkeys/:id', async (req) => {
    if (!sqlite.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').run(req.params.id, req.auth!.user.id).changes) throw notFound('Deze passkey bestaat niet meer.');
    return { ok: true };
  });
}

import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  changePasswordSchema,
  disableTwoFactorSchema,
  enableTwoFactorSchema,
  loginSchema,
  setupSchema,
  twoFactorLoginSchema,
  updateProfileSchema,
  type AuthStatus,
  type LoginResult,
  type TwoFactorSetup,
} from '@rawendos/shared';
import type { Config } from '../config';
import { badRequest, conflict, forbidden, notFound, parse, tooMany, unauthorized } from '../lib/http';
import { burnPasswordCheck, hashPassword, randomToken, verifyPassword } from './crypto';
import { LoginLimiter } from './limiter';
import { isHomeRequest } from './network';
import type { SetupCode } from './setup-code';
import { clearSessionCookie, setSessionCookie } from './plugin';
import { toPublicUser, type AuthService } from './service';
import { createTotpSecret, totpSetupInfo, verifyTotp } from './totp';

const authLimit = { rateLimit: { max: 10, timeWindow: '1 minute' } };

interface PendingLogin {
  userId: number;
  persistent: boolean;
  expiresAt: number;
  attempts: number;
}

export function authRoutes(app: FastifyInstance, opts: { config: Config; service: AuthService; setupCode: SetupCode }) {
  const { config, service, setupCode } = opts;
  const limiter = new LoginLimiter();
  /** Na een juist wachtwoord, wachtend op de 2FA-code. */
  const pendingLogins = new Map<string, PendingLogin>();
  /** Nieuw 2FA-geheim dat nog niet bevestigd is. */
  const pendingSecrets = new Map<number, string>();

  const meta = (req: FastifyRequest, persistent: boolean) => ({
    userAgent: req.headers['user-agent'] ?? '',
    ip: req.ip,
    persistent,
  });

  const assertNotLocked = (ip: string) => {
    const seconds = limiter.lockedFor(ip);
    if (seconds > 0) {
      throw tooMany(`Te veel foute pogingen. Probeer opnieuw over ${Math.ceil(seconds / 60)} minuten.`);
    }
  };

  /** Controleert een 2FA-code of (eenmalige) herstelcode. */
  const checkSecondFactor = (userId: number, secret: string | null, code: string) => {
    const trimmed = code.trim();
    if (/^\d{6}$/.test(trimmed)) return secret !== null && verifyTotp(userId, secret, trimmed);
    return service.consumeRecoveryCode(userId, trimmed);
  };

  app.get('/api/auth/status', { config: { public: true } }, async (req): Promise<AuthStatus> => {
    const setupRequired = !service.hasUsers();
    return {
      setupRequired,
      setupAllowed: setupRequired && isHomeRequest(req),
      setupCode: setupRequired && setupCode.required(),
      passkeys: `${req.protocol}://${req.host}` === config.publicUrl && service.hasPasskeys(),
      user: req.auth ? toPublicUser(req.auth.user) : null,
      actor: req.auth?.actor ? { id: req.auth.actor.id, displayName: req.auth.actor.displayName } : null,
    };
  });

  app.post('/api/auth/setup', { config: { public: true, ...authLimit } }, async (req, reply) => {
    if (service.hasUsers()) throw conflict('Er bestaat al een account.');
    if (!isHomeRequest(req)) {
      throw forbidden('Het eerste account kan je alleen thuis (of via Tailscale) aanmaken.');
    }
    assertNotLocked(req.ip);
    const input = parse(setupSchema, req.body);
    if (!setupCode.matches(input.code)) {
      limiter.fail(req.ip);
      throw badRequest('De installatiecode klopt niet. Je vindt ze in het venster waar je install.sh draaide.', 'wrong_code');
    }
    const passwordHash = await hashPassword(input.password);
    // Nog eens kijken: het rekenen aan het wachtwoord duurt even, en er mag maar één eigenaar zijn.
    if (service.hasUsers()) throw conflict('Er bestaat al een account.');
    const user = service.createUser({
      username: input.username,
      displayName: input.displayName,
      passwordHash,
      // Het eerste account is altijd de beheerder, en de eigenaar.
      role: 'admin',
      owner: true,
    });
    setupCode.clear();
    const { token } = service.createSession(user.id, meta(req, true));
    setSessionCookie(req, reply, config, token, true);
    return { status: 'ok', user: toPublicUser(user) } satisfies LoginResult;
  });

  app.post('/api/auth/login', { config: { public: true, ...authLimit } }, async (req, reply): Promise<LoginResult> => {
    assertNotLocked(req.ip);
    const input = parse(loginSchema, req.body);
    const user = service.findUserByName(input.username);
    const valid = user ? await verifyPassword(user.passwordHash, input.password) : (await burnPasswordCheck(input.password), false);
    if (!user || !valid) {
      limiter.fail(req.ip);
      throw unauthorized('Gebruikersnaam of wachtwoord klopt niet.');
    }

    if (user.totpEnabled) {
      const ticket = randomToken(24);
      pendingLogins.set(ticket, { userId: user.id, persistent: input.remember, expiresAt: Date.now() + 5 * 60_000, attempts: 0 });
      return { status: 'two-factor', ticket };
    }

    limiter.succeed(req.ip);
    const { token } = service.createSession(user.id, meta(req, input.remember));
    setSessionCookie(req, reply, config, token, input.remember);
    return { status: 'ok', user: toPublicUser(user) };
  });

  app.post('/api/auth/login/two-factor', { config: { public: true, ...authLimit } }, async (req, reply): Promise<LoginResult> => {
    assertNotLocked(req.ip);
    const input = parse(twoFactorLoginSchema, req.body);
    const pending = pendingLogins.get(input.ticket);
    if (!pending || pending.expiresAt < Date.now()) {
      pendingLogins.delete(input.ticket);
      throw unauthorized('Je aanmelding is verlopen. Log opnieuw in.');
    }
    const user = service.findUser(pending.userId);
    if (!user) throw unauthorized();

    if (!checkSecondFactor(user.id, user.totpSecret, input.code)) {
      limiter.fail(req.ip);
      pending.attempts += 1;
      if (pending.attempts >= 5) pendingLogins.delete(input.ticket);
      throw unauthorized('Die code klopt niet.');
    }

    pendingLogins.delete(input.ticket);
    limiter.succeed(req.ip);
    const { token } = service.createSession(user.id, meta(req, pending.persistent));
    setSessionCookie(req, reply, config, token, pending.persistent);
    return { status: 'ok', user: toPublicUser(user) };
  });

  app.post('/api/auth/logout', { config: { public: true } }, async (req, reply) => {
    if (req.auth) service.deleteSession(req.auth.sessionId);
    clearSessionCookie(req, reply, config);
    return { ok: true };
  });

  /** Van het account van een gebruiker terug naar het eigen account. */
  app.post('/api/auth/return', async (req) => {
    service.setActingAs(req.auth!.sessionId, null);
    return { ok: true };
  });

  app.patch('/api/auth/profile', async (req) => {
    const auth = req.auth!;
    const input = parse(updateProfileSchema, req.body);
    service.updateUser(auth.user.id, { displayName: input.displayName });
    return toPublicUser(service.findUser(auth.user.id)!);
  });

  app.post('/api/auth/password', { config: authLimit }, async (req) => {
    const auth = req.auth!;
    assertNotLocked(req.ip);
    const input = parse(changePasswordSchema, req.body);
    if (!(await verifyPassword(auth.user.passwordHash, input.current))) {
      limiter.fail(req.ip);
      throw badRequest('Je huidige wachtwoord klopt niet.', 'wrong_password');
    }
    service.updateUser(auth.user.id, { passwordHash: await hashPassword(input.next) });
    // Andere toestellen moeten opnieuw inloggen met het nieuwe wachtwoord.
    service.deleteOtherSessions(auth.user.id, auth.sessionId);
    return { ok: true };
  });

  // ---------------------------------------------------------------- toestellen

  app.get('/api/auth/sessions', async (req) => {
    const auth = req.auth!;
    return service.listSessions(auth.user.id, auth.sessionId);
  });

  app.delete<{ Params: { id: string } }>('/api/auth/sessions/:id', async (req) => {
    const auth = req.auth!;
    const sessionId = service.findSessionByPublicId(auth.user.id, req.params.id);
    if (!sessionId) throw notFound('Dit toestel is al uitgelogd.');
    if (sessionId === auth.sessionId) throw badRequest('Gebruik "Uitloggen" om dit toestel af te melden.');
    service.deleteUserSession(auth.user.id, sessionId);
    return { ok: true };
  });

  app.post('/api/auth/sessions/revoke-others', async (req) => {
    const auth = req.auth!;
    service.deleteOtherSessions(auth.user.id, auth.sessionId);
    return { ok: true };
  });

  // ---------------------------------------------------------------- 2FA

  app.post('/api/auth/two-factor/setup', async (req): Promise<TwoFactorSetup> => {
    const auth = req.auth!;
    if (auth.user.totpEnabled) throw conflict('Tweestapsverificatie staat al aan.');
    const secret = createTotpSecret();
    pendingSecrets.set(auth.user.id, secret);
    return totpSetupInfo(secret, auth.user.username);
  });

  app.post('/api/auth/two-factor/enable', { config: authLimit }, async (req) => {
    const auth = req.auth!;
    const { code } = parse(enableTwoFactorSchema, req.body);
    const secret = pendingSecrets.get(auth.user.id);
    if (!secret) throw badRequest('Start de instelling opnieuw.');
    if (!verifyTotp(auth.user.id, secret, code)) throw badRequest('Die code klopt niet. Kijk of de tijd op je gsm juist staat.');
    pendingSecrets.delete(auth.user.id);
    service.updateUser(auth.user.id, { totpSecret: secret, totpEnabled: true });
    const recoveryCodes = service.replaceRecoveryCodes(auth.user.id);
    return { recoveryCodes };
  });

  app.post('/api/auth/two-factor/disable', { config: authLimit }, async (req) => {
    const auth = req.auth!;
    assertNotLocked(req.ip);
    const input = parse(disableTwoFactorSchema, req.body);
    const passwordOk = await verifyPassword(auth.user.passwordHash, input.password);
    if (!passwordOk || !checkSecondFactor(auth.user.id, auth.user.totpSecret, input.code)) {
      limiter.fail(req.ip);
      throw badRequest('Wachtwoord of code klopt niet.');
    }
    service.updateUser(auth.user.id, { totpSecret: null, totpEnabled: false });
    service.clearRecoveryCodes(auth.user.id);
    return { ok: true };
  });

  // Verlopen aanmeldingen en sessies opruimen.
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [ticket, p] of pendingLogins) if (p.expiresAt < now) pendingLogins.delete(ticket);
    service.pruneExpiredSessions();
  }, 10 * 60_000);
  timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));
}

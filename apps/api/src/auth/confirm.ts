import type { FastifyInstance, FastifyRequest } from 'fastify';
import { confirmIdentitySchema, type ConfirmStatus } from '@rawendos/shared';
import { badRequest, HttpError, parse } from '../lib/http';
import { verifyPassword } from './crypto';
import type { AuthService } from './service';
import { verifyTotp } from './totp';

/** Hoe lang een bevestiging geldt; terminalgebruik verlengt ze. */
export const CONFIRM_TTL = 30 * 60_000;

/**
 * "Bevestig dat jij het bent": voor gevoelige dingen (terminal, herstarten, prullenbak leegmaken)
 * vraagt RawendOS opnieuw je wachtwoord (en 2FA-code). Dat geldt per sessie, 30 minuten.
 * Zo kan iemand met een gestolen cookie of een onbewaakte laptop niet meteen een terminal openen.
 */
export class ConfirmStore {
  private until = new Map<string, number>();

  confirmedUntil(sessionId: string, now = Date.now()) {
    const t = this.until.get(sessionId);
    if (!t || t <= now) {
      this.until.delete(sessionId);
      return null;
    }
    return t;
  }

  confirm(sessionId: string, now = Date.now()) {
    this.until.set(sessionId, now + CONFIRM_TTL);
  }

  /** Bij gebruik verlengen, maar alleen als de bevestiging nog geldt. */
  touch(sessionId: string, now = Date.now()) {
    if (this.confirmedUntil(sessionId, now)) this.until.set(sessionId, now + CONFIRM_TTL);
  }

  /** Gooit een fout die de app herkent: dan toont ze het bevestigvenster en probeert opnieuw. */
  require(req: FastifyRequest) {
    if (!req.auth || !this.confirmedUntil(req.auth.sessionId)) {
      throw new HttpError(403, 'confirm_required', 'Bevestig eerst dat jij het bent.');
    }
  }
}

export function confirmRoutes(app: FastifyInstance, deps: { store: ConfirmStore; service: AuthService }) {
  const { store, service } = deps;

  app.get('/api/auth/confirm', async (req): Promise<ConfirmStatus> => ({
    confirmedUntil: store.confirmedUntil(req.auth!.sessionId),
    twoFactor: req.auth!.user.totpEnabled,
  }));

  app.post('/api/auth/confirm', { config: { rateLimit: { max: 8, timeWindow: '5 minutes' } } }, async (req): Promise<ConfirmStatus> => {
    const input = parse(confirmIdentitySchema, req.body);
    const user = req.auth!.user;
    if (!(await verifyPassword(user.passwordHash, input.password))) throw badRequest('Dit wachtwoord klopt niet.', 'wrong_password');
    if (user.totpEnabled) {
      const code = input.code?.trim() ?? '';
      if (!code) throw badRequest('Vul ook de code uit je authenticator-app in.', 'code_required');
      const ok = /^\d{6}$/.test(code) ? !!user.totpSecret && verifyTotp(user.id, user.totpSecret, code) : service.consumeRecoveryCode(user.id, code);
      if (!ok) throw badRequest('Deze code klopt niet.', 'wrong_code');
    }
    store.confirm(req.auth!.sessionId);
    return { confirmedUntil: store.confirmedUntil(req.auth!.sessionId), twoFactor: user.totpEnabled };
  });
}

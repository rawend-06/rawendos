import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config';
import type { UserRow } from '../db/schema';
import { forbidden, unauthorized } from '../lib/http';
import { PERSISTENT_TTL, type AuthService } from './service';

export const SESSION_COOKIE = 'rawendos_session';

declare module 'fastify' {
  interface FastifyRequest {
    auth: { user: UserRow; sessionId: string } | null;
  }
  interface FastifyContextConfig {
    /** Route is bereikbaar zonder in te loggen. */
    public?: boolean;
    /** Alleen voor de beheerder (server, websites, gebruikers, ...). */
    admin?: boolean;
  }
}

export const isAdmin = (req: FastifyRequest) => req.auth?.user.role === 'admin';

/**
 * Alles onder deze paden is alleen voor de beheerder. Nieuwe beheeronderdelen
 * (websites, containers, terminal, ...) komen hier bij, zodat een vergeten
 * controle in een route nooit een gat wordt.
 */
export const ADMIN_PREFIXES = ['/api/metrics', '/api/system', '/api/users', '/api/sites', '/api/containers', '/api/projects', '/api/jobs', '/api/files', '/api/trash', '/api/terminal', '/api/network', '/api/devices', '/api/firewall', '/api/energy', '/api/databases', '/api/apps'];

const isAdminPath = (url: string) => {
  const path = url.split('?')[0]!;
  return ADMIN_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
};

export function setSessionCookie(reply: FastifyReply, config: Config, token: string, persistent: boolean) {
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    // Zonder maxAge verdwijnt de cookie als de browser sluit.
    maxAge: persistent ? PERSISTENT_TTL / 1000 : undefined,
  });
}

export function clearSessionCookie(reply: FastifyReply, config: Config) {
  reply.clearCookie(SESSION_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.cookieSecure });
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Leest bij elk API-verzoek de sessiecookie en weigert verzoeken zonder geldige
 * sessie, behalve op routes met `config: { public: true }`.
 */
export function registerAuthGuard(app: FastifyInstance, service: AuthService) {
  app.decorateRequest('auth', null);

  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;

    // Beschermt tegen CSRF: wijzigingen alleen vanaf dezelfde site.
    if (!SAFE_METHODS.has(req.method)) {
      const origin = req.headers.origin;
      if (origin) {
        let originHost = '';
        try {
          originHost = new URL(origin).host;
        } catch {
          /* ongeldige origin */
        }
        if (originHost !== req.headers.host) throw forbidden('Verzoek van een andere website geweigerd.');
      }
    }

    const token = req.cookies[SESSION_COOKIE];
    if (token) req.auth = service.resolveSession(token, req.ip);

    if (!req.auth && !req.routeOptions.config.public) throw unauthorized();
    // Op het geregistreerde routepatroon controleren, niet op de ruwe URL (geen omweg via %-codes of hoofdletters).
    const route = req.routeOptions.url ?? req.url;
    if ((req.routeOptions.config.admin || isAdminPath(route) || isAdminPath(req.url.toLowerCase())) && !isAdmin(req)) {
      throw forbidden('Alleen de beheerder kan dit zien of doen.');
    }
  });
}

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { canManageUser, createUserSchema, resetPasswordSchema, updateUserSchema, type ManagedUser } from '@rawendos/shared';
import { hashPassword } from '../auth/crypto';
import type { ConfirmStore } from '../auth/confirm';
import type { AuthService } from '../auth/service';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/http';

const idParams = z.object({ id: z.coerce.number().int().positive() });

/**
 * Gebruikersbeheer. Alleen de beheerder kan hier komen: /api/users staat in
 * ADMIN_PREFIXES (auth/plugin.ts). Alleen de eigenaar (het eerste account) gaat over andere
 * beheerders, en niemand kan aan de eigenaar. Zo blijft er ook altijd een beheerder over.
 */
export function userRoutes(app: FastifyInstance, service: AuthService, confirm: ConfirmStore) {
  const find = (id: number) => {
    const user = service.findUser(id);
    if (!user) throw notFound('Gebruiker niet gevonden.');
    return user;
  };
  /** De gebruiker, als jij die mag beheren. */
  const manageable = (req: FastifyRequest, id: number) => {
    const user = find(id);
    if (user.owner) throw forbidden('Niemand anders kan het account van de eigenaar aanpassen.');
    if (!canManageUser(req.auth!.user, user)) throw forbidden('Alleen de eigenaar kan een andere beheerder aanpassen.');
    return user;
  };
  const byId = (id: number): ManagedUser => service.listUsers().find((u) => u.id === id)!;

  app.get('/api/users', async () => service.listUsers());

  app.post('/api/users', async (req) => {
    const input = parse(createUserSchema, req.body);
    if (input.role === 'admin' && !req.auth!.user.owner) throw forbidden('Alleen de eigenaar kan beheerders toevoegen.');
    if (service.findUserByName(input.username)) throw conflict('Die gebruikersnaam bestaat al.');
    const user = service.createUser({
      username: input.username,
      displayName: input.displayName,
      passwordHash: await hashPassword(input.password),
      role: input.role,
    });
    return byId(user.id);
  });

  app.patch('/api/users/:id', async (req) => {
    const { id } = parse(idParams, req.params);
    const input = parse(updateUserSchema, req.body);
    if (id === req.auth!.user.id) throw badRequest('Wijzig je naam via Instellingen › Account. Je eigen rol kan je niet wijzigen.');
    const user = manageable(req, id);
    if (input.role && input.role !== user.role && !req.auth!.user.owner) throw forbidden('Alleen de eigenaar kan rollen wijzigen.');
    service.updateUser(id, { ...(input.displayName ? { displayName: input.displayName } : {}), ...(input.role ? { role: input.role } : {}) });
    return byId(id);
  });

  /** Nieuw wachtwoord instellen voor iemand die het vergeten is; die wordt overal uitgelogd (ook passkeys en app-wachtwoorden). */
  app.post('/api/users/:id/password', async (req) => {
    const { id } = parse(idParams, req.params);
    const { password } = parse(resetPasswordSchema, req.body);
    if (id === req.auth!.user.id) throw badRequest('Wijzig je eigen wachtwoord via Instellingen › Beveiliging.');
    manageable(req, id);
    service.updateUser(id, { passwordHash: await hashPassword(password) });
    service.revokeAccess(id);
    return { ok: true };
  });

  /** Iemand overal uitloggen. */
  app.post('/api/users/:id/sign-out', async (req) => {
    const { id } = parse(idParams, req.params);
    if (id === req.auth!.user.id) throw badRequest('Gebruik Instellingen › Beveiliging voor je eigen toestellen.');
    manageable(req, id);
    service.deleteAllSessions(id);
    return { ok: true };
  });

  /** Het account van een gebruiker openen. Terug gaat via /api/auth/return. */
  app.post('/api/users/:id/open', async (req) => {
    const { id } = parse(idParams, req.params);
    const user = find(id);
    if (id === req.auth!.user.id) throw badRequest('Dit is je eigen account.');
    if (user.role !== 'user') throw badRequest('Het account van een andere beheerder kan je niet openen.');
    confirm.require(req);
    service.setActingAs(req.auth!.sessionId, id);
    return { ok: true };
  });

  app.delete('/api/users/:id', async (req) => {
    const { id } = parse(idParams, req.params);
    if (id === req.auth!.user.id) throw badRequest('Je kan je eigen account niet verwijderen.');
    manageable(req, id);
    service.deleteUser(id);
    return { ok: true };
  });
}

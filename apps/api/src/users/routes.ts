import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createUserSchema, resetPasswordSchema, updateUserSchema, type ManagedUser } from '@rawendos/shared';
import { hashPassword } from '../auth/crypto';
import type { AuthService } from '../auth/service';
import { badRequest, conflict, notFound, parse } from '../lib/http';

const idParams = z.object({ id: z.coerce.number().int().positive() });

/**
 * Gebruikersbeheer. Alleen de beheerder kan hier komen: /api/users staat in
 * ADMIN_PREFIXES (auth/plugin.ts). Er blijft altijd minstens één beheerder over.
 */
export function userRoutes(app: FastifyInstance, service: AuthService) {
  const find = (id: number) => {
    const user = service.findUser(id);
    if (!user) throw notFound('Gebruiker niet gevonden.');
    return user;
  };
  const byId = (id: number): ManagedUser => service.listUsers().find((u) => u.id === id)!;

  app.get('/api/users', async () => service.listUsers());

  app.post('/api/users', async (req) => {
    const input = parse(createUserSchema, req.body);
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
    const user = find(id);
    if (input.role && input.role !== user.role && user.role === 'admin') {
      if (id === req.auth!.user.id) throw badRequest('Je kan jezelf geen beheerder-af maken. Laat een andere beheerder dit doen.');
      if (service.adminIds().length <= 1) throw badRequest('Er moet minstens één beheerder overblijven.');
    }
    service.updateUser(id, { ...(input.displayName ? { displayName: input.displayName } : {}), ...(input.role ? { role: input.role } : {}) });
    return byId(id);
  });

  /** Nieuw wachtwoord instellen voor iemand die het vergeten is; die wordt overal uitgelogd. */
  app.post('/api/users/:id/password', async (req) => {
    const { id } = parse(idParams, req.params);
    const { password } = parse(resetPasswordSchema, req.body);
    find(id);
    if (id === req.auth!.user.id) throw badRequest('Wijzig je eigen wachtwoord via Instellingen › Beveiliging.');
    service.updateUser(id, { passwordHash: await hashPassword(password) });
    service.deleteAllSessions(id);
    return { ok: true };
  });

  /** Iemand overal uitloggen. */
  app.post('/api/users/:id/sign-out', async (req) => {
    const { id } = parse(idParams, req.params);
    find(id);
    if (id === req.auth!.user.id) throw badRequest('Gebruik Instellingen › Beveiliging voor je eigen toestellen.');
    service.deleteAllSessions(id);
    return { ok: true };
  });

  app.delete('/api/users/:id', async (req) => {
    const { id } = parse(idParams, req.params);
    const user = find(id);
    if (id === req.auth!.user.id) throw badRequest('Je kan je eigen account niet verwijderen.');
    if (user.role === 'admin' && service.adminIds().length <= 1) throw badRequest('Er moet minstens één beheerder overblijven.');
    service.deleteUser(id);
    return { ok: true };
  });
}

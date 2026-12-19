import { z } from 'zod';

/** Schema's en types die frontend en backend allebei gebruiken. */

export const usernameSchema = z
  .string()
  .trim()
  .min(2, 'Minstens 2 tekens')
  .max(32, 'Maximaal 32 tekens')
  .regex(/^[a-zA-Z0-9._-]+$/, 'Alleen letters, cijfers, punt, streepje en liggend streepje');

/** Komt van install.sh; maakt dat alleen wie op de server kan het eerste account maakt. */
export const setupCodeSchema = z.string().trim().max(64);

export const displayNameSchema = z.string().trim().min(1, 'Vul een naam in').max(48, 'Maximaal 48 tekens');

export const passwordSchema = z
  .string()
  .min(10, 'Minstens 10 tekens')
  .max(256, 'Maximaal 256 tekens');

export const setupSchema = z.object({
  username: usernameSchema,
  displayName: displayNameSchema,
  password: passwordSchema,
  code: setupCodeSchema.optional(),
});
export type SetupInput = z.infer<typeof setupSchema>;

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Vul je gebruikersnaam in').max(64),
  password: z.string().min(1, 'Vul je wachtwoord in').max(256),
  remember: z.boolean().default(true),
});
export type LoginInput = z.input<typeof loginSchema>;

export const totpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'De code bestaat uit 6 cijfers');

/** Bij inloggen mag ook een herstelcode (xxxxx-xxxxx) gebruikt worden. */
export const twoFactorLoginSchema = z.object({
  ticket: z.string().min(16).max(128),
  code: z.string().trim().min(6, 'Vul de code in').max(16),
});
export type TwoFactorLoginInput = z.infer<typeof twoFactorLoginSchema>;

export const changePasswordSchema = z.object({
  current: z.string().min(1, 'Vul je huidige wachtwoord in').max(256),
  next: passwordSchema,
});

export const updateProfileSchema = z.object({
  displayName: displayNameSchema,
});

export const enableTwoFactorSchema = z.object({ code: totpCodeSchema });

export const disableTwoFactorSchema = z.object({
  password: z.string().min(1, 'Vul je wachtwoord in').max(256),
  code: z.string().trim().min(6, 'Vul de code in').max(16),
});

/**
 * Rollen:
 *  - admin: beheerder, mag alles (server, websites, gebruikers, ...)
 *    (alleen de eigenaar, het eerste account, beheert ook de andere beheerders)
 *  - user: gebruiker, alleen de persoonlijke onderdelen (agenda, taken, notities, ...)
 */
export const roles = ['admin', 'user'] as const;
export type Role = (typeof roles)[number];
export const roleSchema = z.enum(roles, 'Kies een rol');

export const roleLabels: Record<Role, string> = { admin: 'Beheerder', user: 'Gebruiker' };

export interface PublicUser {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  /** Het eerste account: een beheerder waar andere beheerders niet aan kunnen. */
  owner: boolean;
  twoFactorEnabled: boolean;
}

// ---------------------------------------------------------------- gebruikersbeheer (alleen beheerder)

export const createUserSchema = z.object({
  username: usernameSchema,
  displayName: displayNameSchema,
  password: passwordSchema,
  role: roleSchema.default('user'),
});
export type CreateUserInput = z.input<typeof createUserSchema>;

export const updateUserSchema = z.object({
  displayName: displayNameSchema.optional(),
  role: roleSchema.optional(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const resetPasswordSchema = z.object({ password: passwordSchema });

/** De eigenaar beheert iedereen behalve zichzelf, een andere beheerder alleen gewone gebruikers. */
export const canManageUser = (me: Pick<PublicUser, 'id' | 'role' | 'owner'>, target: Pick<PublicUser, 'id' | 'role' | 'owner'>) =>
  me.role === 'admin' && me.id !== target.id && !target.owner && (me.owner || target.role === 'user');

export interface ManagedUser extends PublicUser {
  createdAt: number;
  /** Laatste activiteit op een toestel dat nog ingelogd is (null = nu nergens ingelogd). */
  lastSeenAt: number | null;
  sessions: number;
}

export interface AuthStatus {
  /** Er bestaat nog geen account: eerst instellen. */
  setupRequired: boolean;
  /** Instellen mag alleen vanaf het thuisnetwerk of Tailscale. */
  setupAllowed: boolean;
  /** Bij het instellen is de code van het installatiescript nodig. */
  setupCode: boolean;
  /** Op dit adres kan je inloggen met Face ID of vingerafdruk. */
  passkeys: boolean;
  user: PublicUser | null;
  /** De beheerder die nu het account van `user` geopend heeft (anders null). */
  actor: Pick<PublicUser, 'id' | 'displayName'> | null;
}

export type LoginResult =
  | { status: 'ok'; user: PublicUser }
  | { status: 'two-factor'; ticket: string };

export interface SessionInfo {
  id: string;
  label: string;
  ip: string;
  createdAt: number;
  lastSeenAt: number;
  current: boolean;
}

// ---------------------------------------------------------------- passkeys (Face ID, vingerafdruk)

export interface PasskeyInfo {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface PasskeyList {
  /** Passkeys horen bij één adres; elders kan je ze niet maken of gebruiken. */
  origin: string;
  items: PasskeyInfo[];
}

export const passkeyNameSchema = z.string().trim().min(1, 'Geef een naam').max(40, 'Maximaal 40 tekens');

/** Het antwoord van de browser; @simplewebauthn controleert de inhoud. */
const credentialSchema = z.looseObject({ id: z.string().min(1).max(1400), rawId: z.string().max(1400), type: z.literal('public-key'), response: z.looseObject({}) });
export const passkeyRegisterSchema = z.object({ name: passkeyNameSchema, response: credentialSchema });
export const passkeyLoginSchema = z.object({ ticket: z.string().min(16).max(128), response: credentialSchema, remember: z.boolean().default(true) });

export interface TwoFactorSetup {
  secret: string;
  otpauthUrl: string;
  qrDataUrl: string;
}

export interface ApiErrorBody {
  error: string;
  message: string;
}

import { z } from 'zod';
import type { Role } from './auth';

/**
 * Soorten meldingen die je apart aan of uit zet. `kinds` zijn de meldingen die erbij horen;
 * `path` is de pagina die opengaat als je op een pushmelding tikt.
 */
export const notificationGroups = [
  { id: 'agenda', label: 'Afspraken', description: 'Herinneringen die je bij een afspraak instelt.', kinds: ['agenda'], path: '/agenda', admin: false },
  { id: 'tasks', label: 'Taken', description: 'Herinneringen bij je taken.', kinds: ['task'], path: '/taken', admin: false },
  { id: 'tomorrow', label: 'Avondoverzicht', description: 'Elke avond wat er morgen op je wacht.', kinds: ['tomorrow'], path: '/morgen', admin: false },
  { id: 'countdown', label: 'Aftellen', description: 'Als de dag er is.', kinds: ['countdown'], path: '/aftellen', admin: false },
  { id: 'print', label: 'Afdrukken', description: 'Als een afdruk van jou mislukt.', kinds: ['printer.job'], path: '/printer', admin: false },
  { id: 'sites', label: 'Websites online of offline', description: 'Als een site niet meer antwoordt, en als ze terug is.', kinds: ['site.offline', 'site.online'], path: '/websites', admin: true },
  { id: 'jobs', label: 'Installaties en updates', description: 'Als het bijwerken van een site of app klaar of mislukt is.', kinds: ['site.job', 'app.job'], path: '/websites', admin: true },
  { id: 'server', label: 'Server in de problemen', description: 'Te warm, zwaar belast, of schijf of geheugen bijna vol.', kinds: ['server.cpu', 'server.memory', 'server.temperature', 'server.disk'], path: '/server', admin: true },
  { id: 'restart', label: 'Server weg of terug', description: 'Als de server niet antwoordt, en als hij na een herstart terug is.', kinds: ['agent.offline', 'agent.online', 'server.restart'], path: '/server', admin: true },
  { id: 'internet', label: 'Internet', description: 'Als de verbinding wegvalt en terugkomt.', kinds: ['network.offline', 'network.online'], path: '/netwerk', admin: true },
  { id: 'device', label: 'Nieuw toestel', description: 'Als er een onbekend toestel op je netwerk komt.', kinds: ['network.device'], path: '/apparaten', admin: true },
  { id: 'printer', label: 'Printer', description: 'Toner, drum of papier op, storing of offline.', kinds: ['printer'], path: '/printer', admin: true },
] as const satisfies readonly { id: string; label: string; description: string; kinds: readonly string[]; path: string; admin: boolean }[];

export type NotificationGroupId = (typeof notificationGroups)[number]['id'];

/** De groep van een melding; nagebootste meldingen ("demo.…") horen bij dezelfde groep. */
export const notificationGroup = (kind: string) => {
  const plain = kind.replace(/^demo\./, '');
  return notificationGroups.find((g) => (g.kinds as readonly string[]).includes(plain)) ?? null;
};

export const visibleNotificationGroups = (role: Role) => notificationGroups.filter((g) => !g.admin || role === 'admin');

/** Per groep: tonen in RawendOS (`app`) en ook op je toestellen (`push`). Wat ontbreekt staat aan. */
export const notificationSettingsSchema = z.partialRecord(
  z.enum(notificationGroups.map((g) => g.id) as [NotificationGroupId, ...NotificationGroupId[]]),
  z.object({ app: z.boolean(), push: z.boolean() }),
);
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;

export const notificationChoice = (settings: NotificationSettings | null, id: NotificationGroupId) => {
  const choice = settings?.[id] ?? { app: true, push: true };
  // Wat je niet wil zien, komt ook niet op je gsm.
  return { app: choice.app, push: choice.app && choice.push };
};

// ---------------------------------------------------------------- pushmeldingen

/** Alleen de pushdiensten van de browsers zelf; zo kan niemand de server elders naartoe laten bellen. */
const PUSH_ENDPOINT = /^https:\/\/(fcm\.googleapis\.com|([a-z0-9-]+\.)+(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))\/\S+$/;

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().max(2000).regex(PUSH_ENDPOINT, 'Deze browser gebruikt een onbekende pushdienst.'),
  keys: z.object({ p256dh: z.string().regex(/^[\w-]{80,100}=*$/), auth: z.string().regex(/^[\w-]{16,40}=*$/) }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

export interface PushDevice {
  id: number;
  label: string;
  endpoint: string;
  createdAt: number;
}

export interface PushInfo {
  publicKey: string;
  devices: PushDevice[];
}

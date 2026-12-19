import { useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { PushInfo } from '@rawendos/shared';
import { useActor, useUser } from '@/features/auth/queries';
import { api } from '@/lib/api';

/** Waarom pushmeldingen hier (nog) niet kunnen, of null als het wel kan. */
export function pushProblem(): string | null {
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  if (!window.isSecureContext) return 'Open RawendOS via het https-adres; op het lokale adres laat de browser dit niet toe.';
  if (ios && !window.matchMedia('(display-mode: standalone)').matches) return 'Zet RawendOS eerst op je beginscherm (Delen › Zet op beginscherm) en open hem van daar.';
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'Deze browser kent geen pushmeldingen.';
  if (Notification.permission === 'denied') return 'Je hebt meldingen geweigerd. Sta ze weer toe in de instellingen van je browser of gsm.';
  return null;
}

const registration = async () => {
  const found = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  return found && 'pushManager' in found ? found : null;
};
const current = async () => (await (await registration())?.pushManager.getSubscription()) ?? null;
const save = (s: PushSubscription) => api.post('/api/push', { endpoint: s.endpoint, keys: s.toJSON().keys });

async function enable(publicKey: string) {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Je browser heeft geen toestemming gegeven voor meldingen.');
  const reg = await registration();
  if (!reg) throw new Error('De app is nog niet helemaal geladen. Herlaad de pagina en probeer opnieuw.');
  // Een oud abonnement kan bij een andere sleutel horen; dan begint de browser beter opnieuw.
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  await save(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey }));
}

const key = ['push'];
const fetchInfo = async () => {
  const info = await api.get<PushInfo>('/api/push');
  const endpoint = (await current())?.endpoint;
  return { ...info, here: info.devices.find((d) => d.endpoint === endpoint)?.id ?? null };
};

export const usePush = () => useQuery({ queryKey: key, queryFn: fetchInfo });

export function usePushActions() {
  const qc = useQueryClient();
  const onSettled = () => qc.invalidateQueries({ queryKey: key });
  return {
    enable: useMutation({ mutationFn: enable, onSettled }),
    remove: useMutation({
      mutationFn: async ({ id, here }: { id: number; here: boolean }) => {
        await api.delete(`/api/push/${id}`);
        if (here) await (await current())?.unsubscribe();
      },
      onSettled,
    }),
  };
}

/**
 * Eén keer in de app: opent de pagina van een aangetikte melding, en houdt het abonnement van deze
 * browser juist. Is hier iemand anders ingelogd, dan stoppen de meldingen van de vorige gebruiker.
 */
export function usePushHost() {
  const navigate = useNavigate();
  const user = useUser();
  const actor = useActor();

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent<{ type?: string; path?: string }>) => {
      if (e.data?.type === 'rawendos-open' && e.data.path?.startsWith('/')) void navigate({ to: e.data.path });
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate]);

  useEffect(() => {
    if (actor) return;
    void (async () => {
      const mine = await current();
      if (!mine) return;
      const { devices } = await api.get<PushInfo>('/api/push');
      // Opnieuw bewaren koppelt het aan de huidige sessie, zodat uitloggen het ook stopt.
      if (devices.some((d) => d.endpoint === mine.endpoint)) await save(mine);
      else await mine.unsubscribe();
    })().catch(() => {});
  }, [user.id, actor]);
}

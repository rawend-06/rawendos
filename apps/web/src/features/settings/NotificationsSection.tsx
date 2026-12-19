import { BellRing, Laptop, Send, Smartphone, SlidersHorizontal, Trash2 } from 'lucide-react';
import { notificationChoice, visibleNotificationGroups, type NotificationGroupId } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { toast } from '@/components/ui/Toaster';
import { usePref } from '@/features/admin/queries';
import { useActor, useUser } from '@/features/auth/queries';
import { pushProblem, usePush, usePushActions } from '@/features/notifications/push';
import { Switch } from '@/features/personal/ui';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { relativeTime } from '@/lib/format';

/** Welke meldingen je krijgt, en op welke toestellen. */
export function NotificationsSection() {
  return (
    <Deck className="grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] grid-rows-1" labels={['Per soort', 'Op je gsm']}>
      <KindsCard />
      <DevicesCard />
    </Deck>
  );
}

function KindsCard() {
  const { role } = useUser();
  const pref = usePref('notifications.settings', {});

  const set = (id: NotificationGroupId, change: Partial<{ app: boolean; push: boolean }>) => {
    const now = pref.value[id] ?? { app: true, push: true };
    pref.set({ ...pref.value, [id]: { ...now, ...change } });
  };

  return (
    <Card>
      <CardHeader icon={<SlidersHorizontal />} title="Per soort" description="Kies wat je wil weten: in RawendOS, en ook als pushmelding op je toestellen." />
      <CardBody className="pt-2">
        <div className="sticky top-0 z-10 flex justify-end gap-3 pb-1 text-center text-[11.5px] font-medium text-subtle" aria-hidden>
          <span className="w-14">RawendOS</span>
          <span className="w-14">Push</span>
        </div>
        <ul className="divide-y divide-line">
          {visibleNotificationGroups(role).map((g) => {
            const choice = notificationChoice(pref.value, g.id);
            return (
              <li key={g.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium">{g.label}</p>
                  <p className="text-[12.5px] leading-snug text-subtle">{g.description}</p>
                </div>
                <span className="grid w-14 shrink-0 place-items-center">
                  <Switch checked={choice.app} onChange={(app) => set(g.id, { app })} label={`${g.label} in RawendOS`} />
                </span>
                <span className={cn('grid w-14 shrink-0 place-items-center', !choice.app && 'pointer-events-none opacity-40')} inert={!choice.app}>
                  <Switch checked={choice.push} onChange={(push) => set(g.id, { push })} label={`${g.label} als pushmelding`} />
                </span>
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}

function DevicesCard() {
  const push = usePush();
  const { enable, remove } = usePushActions();
  const actor = useActor();
  const problem = pushProblem();
  const here = push.data?.here ?? null;

  const test = () =>
    api.post<{ devices: number }>('/api/notifications/test').then(
      (r) => toast.info(r.devices ? `Verstuurd naar ${r.devices} ${r.devices === 1 ? 'toestel' : 'toestellen'}.` : 'Verstuurd. Er staan nog geen toestellen aan voor push.'),
      (e) => toast.error(errorMessage(e)),
    );

  return (
    <Card>
      <CardHeader icon={<BellRing />} tone="violet" title="Pushmeldingen" description="Een melding op je gsm of laptop, ook als RawendOS dicht is." />
      <CardBody className="flex flex-col gap-4">
        {actor ? (
          <p className="rounded-2xl bg-sunken p-3 text-[13px] text-muted">Pushmeldingen zet deze gebruiker zelf aan op zijn of haar toestel.</p>
        ) : here ? (
          <Button onClick={() => remove.mutate({ id: here, here: true }, { onSuccess: () => toast.info('Dit toestel krijgt geen pushmeldingen meer.') })} loading={remove.isPending}>
            Uitzetten op dit toestel
          </Button>
        ) : problem ? (
          <p className="rounded-2xl bg-sunken p-3 text-[13px] leading-relaxed text-muted">{problem}</p>
        ) : (
          <Button
            variant="primary"
            loading={enable.isPending}
            disabled={!push.data}
            onClick={() => enable.mutate(push.data!.publicKey, { onSuccess: () => toast.success('Dit toestel krijgt nu pushmeldingen.'), onError: (e) => toast.error(errorMessage(e)) })}
          >
            Aanzetten op dit toestel
          </Button>
        )}

        {!!push.data?.devices.length && (
          <ul className="divide-y divide-line">
            {push.data.devices.map((d) => {
              const Icon = /iPhone|iPad|Android/.test(d.label) ? Smartphone : Laptop;
              return (
                <li key={d.id} className="flex items-center gap-3 py-2">
                  <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-sunken text-muted">
                    <Icon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-[13.5px] font-medium">
                      <span className="truncate">{d.label}</span>
                      {d.id === here && <Badge tone="success">dit toestel</Badge>}
                    </p>
                    <p className="text-[12px] text-subtle">sinds {relativeTime(d.createdAt)}</p>
                  </div>
                  {!actor && (
                    <Button size="icon" variant="ghost" aria-label={`Pushmeldingen op ${d.label} stoppen`} onClick={() => remove.mutate({ id: d.id, here: d.id === here })}>
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <div className="mt-auto space-y-2">
          <Button className="w-full" icon={<Send className="size-4" />} onClick={test}>
            Testmelding sturen
          </Button>
          <p className="text-[12px] leading-relaxed text-subtle">Pushmeldingen gaan versleuteld via Apple, Google, Mozilla of Microsoft; zij kunnen de tekst niet lezen.</p>
        </div>
      </CardBody>
    </Card>
  );
}

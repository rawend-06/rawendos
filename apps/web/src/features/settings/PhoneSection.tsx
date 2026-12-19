import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarSync, Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import type { AppPasswordList, CreatedAppPassword } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { Segmented } from '@/components/ui/Segmented';
import { toast } from '@/components/ui/Toaster';
import { ErrorLine } from '@/features/auth/LoginPage';
import { useUser } from '@/features/auth/queries';
import { InfoRow, copyText } from '@/features/network/parts';
import { api, errorMessage } from '@/lib/api';
import { relativeTime } from '@/lib/format';

const key = ['app-passwords'];
const useAppPasswords = () => useQuery({ queryKey: key, queryFn: () => api.get<AppPasswordList>('/api/app-passwords') });

type Device = 'iphone' | 'android' | 'laptop';
const guess = (): Device => (/iPhone|iPad/.test(navigator.userAgent) ? 'iphone' : /Android/.test(navigator.userAgent) ? 'android' : 'laptop');

/** Je agenda in de gewone agenda-app van je gsm of laptop (CalDAV). */
export function PhoneSection() {
  return (
    <Deck className="grid-cols-2 grid-rows-1" labels={['App-wachtwoorden', 'Zo stel je het in']}>
      <PasswordsCard />
      <GuideCard />
    </Deck>
  );
}

function PasswordsCard() {
  const qc = useQueryClient();
  const list = useAppPasswords();
  const [adding, setAdding] = useState(false);
  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/api/app-passwords/${id}`),
    onSuccess: () => toast.info('Dat toestel kan niet meer bij je agenda.'),
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  const items = list.data?.items ?? [];

  return (
    <Card>
      <CardHeader
        icon={<KeyRound />}
        tone="violet"
        title="App-wachtwoorden"
        description="Eén per toestel. Alleen goed voor je agenda; je echte wachtwoord geef je nergens."
        action={
          <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
            Nieuw
          </Button>
        }
      />
      <CardBody>
        {list.isLoading && <div className="h-16 animate-pulse rounded-2xl bg-sunken" />}
        {list.data && !items.length && <p className="py-6 text-center text-[13.5px] text-muted">Nog geen toestel gekoppeld. Maak een app-wachtwoord en volg de stappen.</p>}
        <ul className="divide-y divide-line">
          {items.map((p) => (
            <li key={p.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-medium">{p.name}</p>
                <p className="text-[12.5px] text-subtle">{p.lastUsedAt ? `laatst gebruikt ${relativeTime(p.lastUsedAt)}` : 'nog niet gebruikt'}</p>
              </div>
              <Button size="icon" variant="ghost" aria-label={`${p.name} loskoppelen`} onClick={() => remove.mutate(p.id)}>
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      </CardBody>
      <NewPasswordDialog open={adding} onClose={() => setAdding(false)} origin={list.data?.origin ?? ''} />
    </Card>
  );
}

function NewPasswordDialog({ open, onClose, origin }: { open: boolean; onClose: () => void; origin: string }) {
  const qc = useQueryClient();
  const user = useUser();
  const [name, setName] = useState('');
  const [created, setCreated] = useState<CreatedAppPassword | null>(null);
  const create = useMutation({
    mutationFn: () => api.post<CreatedAppPassword>('/api/app-passwords', { name }),
    onSuccess: (p) => {
      setCreated(p);
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const close = () => {
    onClose();
    setName('');
    setCreated(null);
    create.reset();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title={created ? 'Je app-wachtwoord' : 'Nieuw app-wachtwoord'}
      description={created ? 'Je ziet het maar één keer. Vul het meteen in op je toestel.' : 'Geef het toestel een naam, dan herken je het later.'}
    >
      {created ? (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => void copyText(created.password)}
            className="flex w-full items-center justify-center gap-3 rounded-2xl border border-line bg-sunken p-4 font-mono text-[15px] font-semibold tracking-wide break-all transition-colors hover:border-accent sm:text-[17px]"
          >
            {created.password}
            <Copy className="size-4 shrink-0 text-muted" />
          </button>
          <div>
            <InfoRow label="Server" value={origin} copy />
            <InfoRow label="Gebruikersnaam" value={user.username} copy />
          </div>
          <Button variant="primary" className="w-full" onClick={close}>
            Klaar
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Toestel" placeholder="iPhone van Jan" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus required />
          <ErrorLine message={create.error ? errorMessage(create.error) : null} />
          <Button type="submit" variant="primary" className="w-full" loading={create.isPending} disabled={!name.trim()}>
            Maken
          </Button>
        </form>
      )}
    </Dialog>
  );
}

function GuideCard() {
  const [device, setDevice] = useState<Device>(guess);
  const { data } = useAppPasswords();
  const user = useUser();
  const origin = data?.origin ?? '';
  const host = origin.replace(/^https?:\/\//, '');
  const login = 'Vul je gebruikersnaam in en het app-wachtwoord dat je hiernaast maakte.';

  const steps: Record<Device, ReactNode[]> = {
    iphone: [
      <>Open <b>Instellingen › Apps › Agenda › Agenda-accounts</b> (op oudere iPhones: Instellingen › Agenda › Accounts).</>,
      <>Kies <b>Voeg account toe › Andere › Voeg CalDAV-account toe</b>.</>,
      <>Server: <b>{host}</b>. {login}</>,
      <>Tik op <b>Volgende</b> en laat <b>Agenda’s</b> aanstaan. Je afspraken staan zo in de Agenda-app.</>,
    ],
    android: [
      <>Installeer <b>DAVx⁵</b> (Play Store of gratis via F-Droid). Android kan zelf geen eigen agenda-server toevoegen.</>,
      <>Kies <b>+ › Inloggen met URL en gebruikersnaam</b>.</>,
      <>Basis-URL: <b>{origin}/dav/</b>. {login}</>,
      <>Zet bij <b>CalDAV</b> de agenda’s aan die je wil zien. Ze verschijnen in Google Agenda of Samsung Agenda.</>,
    ],
    laptop: [
      <><b>Windows of Linux:</b> in Thunderbird kies je Agenda › Nieuwe agenda › Op het netwerk.</>,
      <><b>Mac:</b> in Agenda kies je Agenda › Account toevoegen › Andere CalDAV-account › Handmatig.</>,
      <>Adres: <b>{origin}/dav/</b>. {login}</>,
      <>De Outlook-app van Windows kent CalDAV niet. Daar kan je wel een agenda volgen met de link in Agenda › Agenda’s beheren.</>,
    ],
  };

  return (
    <Card>
      <CardHeader icon={<CalendarSync />} tone="blue" title="Zo stel je het in" description="Wat je op je gsm verandert, staat ook in RawendOS, en omgekeerd." />
      <CardBody className="flex flex-col gap-4">
        <div className="self-start">
          <Segmented
            label="Toestel"
            small
            value={device}
            onChange={setDevice}
            options={[
              { id: 'iphone', label: 'iPhone' },
              { id: 'android', label: 'Android' },
              { id: 'laptop', label: 'Laptop' },
            ]}
          />
        </div>
        <ol className="space-y-3">
          {steps[device].map((s, i) => (
            <li key={i} className="flex gap-3 text-[13.5px] leading-relaxed text-muted [&_b]:font-semibold [&_b]:break-words [&_b]:text-fg">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[12px] font-semibold text-accent">{i + 1}</span>
              <span className="min-w-0">{s}</span>
            </li>
          ))}
        </ol>
        <div className="mt-auto rounded-2xl bg-sunken px-3 py-2">
          <InfoRow label="Adres" value={`${origin}/dav/`} copy />
          <InfoRow label="Gebruikersnaam" value={user.username} copy />
        </div>
      </CardBody>
    </Card>
  );
}

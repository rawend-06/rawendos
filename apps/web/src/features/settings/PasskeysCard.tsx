import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fingerprint, Plus, X } from 'lucide-react';
import { useState } from 'react';
import type { PasskeyList } from '@rawendos/shared';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { isCancelled, withConfirm } from '@/features/admin/confirm';
import { passkeysSupported, registerPasskey } from '@/features/auth/passkeys';
import { authStatusQuery } from '@/features/auth/queries';
import { api, errorMessage } from '@/lib/api';
import { relativeTime } from '@/lib/format';

const key = ['auth', 'passkeys'];
const suggestion = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : /Android/.test(navigator.userAgent) ? 'Android' : /Mac/.test(navigator.userAgent) ? 'Mac' : 'Laptop');

/** Inloggen met Face ID, vingerafdruk of de pincode van je toestel. */
export function PasskeysCard({ className }: { className?: string }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: key, queryFn: () => api.get<PasskeyList>('/api/auth/passkeys') });
  const [name, setName] = useState<string | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: authStatusQuery.queryKey });
  };
  const add = useMutation({
    mutationFn: (n: string) => withConfirm(() => registerPasskey(n), 'Een passkey toevoegen vraagt een bevestiging.'),
    onSuccess: () => {
      setName(null);
      toast.success('Je kan nu inloggen zonder wachtwoord.');
      refresh();
    },
    onError: (e) => !isCancelled(e) && toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/api/auth/passkeys/${encodeURIComponent(id)}`),
    onSuccess: () => toast.info('Passkey verwijderd. Wis hem ook in de wachtwoorden van je toestel.'),
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: refresh,
  });

  const items = list.data?.items ?? [];
  const here = list.data?.origin === window.location.origin;
  const problem = !list.data ? null : !here ? `Dit werkt alleen op ${list.data.origin}.` : !passkeysSupported() ? 'Deze browser kent geen passkeys.' : null;

  return (
    <Card className={className}>
      <CardHeader
        icon={<Fingerprint />}
        tone="violet"
        title="Face ID of vingerafdruk"
        description="Inloggen zonder wachtwoord of code (passkeys). Je gezicht of vinger verlaat je toestel nooit."
        action={
          <Button size="sm" variant="primary" icon={<Plus className="size-4" />} disabled={!list.data || !!problem} onClick={() => setName(suggestion())}>
            Toevoegen
          </Button>
        }
      />
      <CardBody className="pt-3">
        {problem && <p className="text-[13px] text-subtle">{problem}</p>}
        {!problem && list.data && !items.length && <p className="text-[13px] text-subtle">Nog geen toestel. Voeg dit toestel toe, dan log je voortaan in met één blik of tik.</p>}
        {!!items.length && (
          <ul className="flex flex-wrap gap-2">
            {items.map((p) => (
              <li key={p.id} className="glass-tile flex items-center gap-2 rounded-2xl py-1.5 pr-1.5 pl-3">
                <span className="text-[13px]">
                  <span className="font-medium">{p.name}</span>
                  <span className="ml-1.5 text-[12px] text-subtle">{p.lastUsedAt ? `gebruikt ${relativeTime(p.lastUsedAt)}` : `sinds ${relativeTime(p.createdAt)}`}</span>
                </span>
                <Button size="icon" variant="ghost" className="size-7" aria-label={`${p.name} verwijderen`} onClick={() => remove.mutate(p.id)}>
                  <X className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
      <Dialog open={name !== null} onOpenChange={(o) => !o && setName(null)} title="Dit toestel toevoegen" description="Je toestel vraagt daarna je gezicht, vinger of pincode.">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate(name!.trim());
          }}
        >
          <Field label="Naam" value={name ?? ''} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus required />
          <Button type="submit" variant="primary" className="w-full" loading={add.isPending} disabled={!name?.trim()}>
            Verder
          </Button>
        </form>
      </Dialog>
    </Card>
  );
}

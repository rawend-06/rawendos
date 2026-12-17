import { Deck } from '@/components/layout/Deck';
import { KeyRound, UserRound } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { passwordSchema } from '@rawendos/shared';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { ErrorLine } from '@/features/auth/LoginPage';
import { PasswordMeter } from '@/features/auth/PasswordMeter';
import { useChangePassword, useUpdateProfile, useUser } from '@/features/auth/queries';
import { errorMessage } from '@/lib/api';

export function AccountSection() {
  return (
    <Deck className="grid-cols-2 grid-rows-1" labels={['Profiel', 'Wachtwoord']}>
      <ProfileCard />
      <PasswordCard />
    </Deck>
  );
}

function ProfileCard() {
  const user = useUser();
  const update = useUpdateProfile();
  const [name, setName] = useState(user.displayName);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    update.mutate(
      { displayName: name.trim() },
      { onSuccess: () => toast.success('Naam opgeslagen'), onError: (err) => toast.error(errorMessage(err)) },
    );
  };

  return (
    <Card>
      <CardHeader icon={<UserRound />} tone="violet" title="Profiel" description="Zo spreekt RawendOS je aan." />
      <CardBody>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Naam" value={name} onChange={(e) => setName(e.target.value)} maxLength={48} required />
          <Field label="Gebruikersnaam" value={user.username} disabled hint="Hiermee log je in. Die kan je niet wijzigen." />
          <Button type="submit" variant="primary" loading={update.isPending} disabled={name.trim() === user.displayName || !name.trim()}>
            Opslaan
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}

function PasswordCard() {
  const change = useChangePassword();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next !== confirm) return setError('De nieuwe wachtwoorden zijn niet gelijk.');
    const valid = passwordSchema.safeParse(next);
    if (!valid.success) return setError(valid.error.issues[0]?.message ?? 'Ongeldig wachtwoord.');
    change.mutate(
      { current, next },
      {
        onSuccess: () => {
          toast.success('Wachtwoord gewijzigd. Andere toestellen zijn uitgelogd.');
          setCurrent('');
          setNext('');
          setConfirm('');
        },
        onError: (err) => setError(errorMessage(err)),
      },
    );
  };

  return (
    <Card>
      <CardHeader icon={<KeyRound />} title="Wachtwoord" description="Na het wijzigen worden je andere toestellen uitgelogd." />
      <CardBody>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Huidig wachtwoord" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
          <div className="space-y-2">
            <Field label="Nieuw wachtwoord" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
            <PasswordMeter password={next} />
          </div>
          <Field label="Nieuw wachtwoord herhalen" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          <ErrorLine message={error} />
          <Button type="submit" variant="primary" loading={change.isPending}>
            Wachtwoord wijzigen
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}

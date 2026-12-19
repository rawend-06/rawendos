import { useNavigate } from '@tanstack/react-router';
import { House, Sparkles } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { setupSchema } from '@rawendos/shared';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { errorMessage } from '@/lib/api';
import { AuthLayout } from './AuthLayout';
import { ErrorLine } from './LoginPage';
import { PasswordMeter } from './PasswordMeter';
import { useAuthStatus, useSetup } from './queries';

export function SetupPage() {
  const navigate = useNavigate();
  const { data: status } = useAuthStatus();
  const setup = useSetup();
  const [form, setForm] = useState({ displayName: '', username: '', password: '', confirm: '', code: decodeURIComponent(window.location.hash.slice(1)) });
  const [error, setError] = useState<string | null>(null);

  const update = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (form.password !== form.confirm) return setError('De wachtwoorden zijn niet gelijk.');
    const parsed = setupSchema.safeParse(form);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Controleer je gegevens.');
    setup.mutate(parsed.data, {
      onSuccess: () => void navigate({ to: '/' }),
      onError: (err) => setError(errorMessage(err)),
    });
  };

  if (status && !status.setupAllowed) {
    return (
      <AuthLayout>
        <Card className="p-6 text-center sm:p-8">
          <div className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-accent-soft text-accent">
            <House className="size-5" />
          </div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Eerst thuis instellen</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Uit veiligheid maak je het eerste account alleen aan vanaf je thuisnetwerk of via Tailscale. Open RawendOS thuis via het lokale
            adres van je server.
          </p>
        </Card>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <Card className="p-6 sm:p-8">
        <form onSubmit={submit} className="space-y-5">
          <div>
            <div className="mb-4 grid size-11 place-items-center rounded-2xl bg-accent-soft text-accent">
              <Sparkles className="size-5" />
            </div>
            <h1 className="text-[24px] font-semibold tracking-[-0.025em]">Welkom bij RawendOS</h1>
            <p className="mt-1 text-sm text-muted">Maak je account aan. Dit doe je maar één keer.</p>
          </div>
          {status?.setupCode && (
            <Field
              label="Installatiecode"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              value={form.code}
              onChange={update('code')}
              hint="Staat in het venster waar je install.sh draaide. Zo ben jij zeker de eigenaar."
              required
            />
          )}
          <Field label="Je naam" autoComplete="name" value={form.displayName} onChange={update('displayName')} autoFocus required />
          <Field
            label="Gebruikersnaam"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={form.username}
            onChange={update('username')}
            hint="Hiermee log je in. Letters, cijfers, punt of streepje."
            required
          />
          <div className="space-y-2">
            <Field label="Wachtwoord" type="password" autoComplete="new-password" value={form.password} onChange={update('password')} required />
            <PasswordMeter password={form.password} />
          </div>
          <Field
            label="Wachtwoord herhalen"
            type="password"
            autoComplete="new-password"
            value={form.confirm}
            onChange={update('confirm')}
            required
          />
          <ErrorLine message={error} />
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={setup.isPending}>
            Account aanmaken
          </Button>
          <p className="text-center text-xs text-subtle">Dit eerste account is de eigenaar. Zet daarna meteen tweestapsverificatie aan via Instellingen.</p>
        </form>
      </Card>
    </AuthLayout>
  );
}

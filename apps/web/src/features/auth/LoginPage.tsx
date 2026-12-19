import { useNavigate } from '@tanstack/react-router';
import { AnimatePresence, motion, useAnimationControls } from 'motion/react';
import { ArrowLeft, ArrowRight, Fingerprint, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { isCancelled } from '@/features/admin/confirm';
import { errorMessage } from '@/lib/api';
import { AuthLayout } from './AuthLayout';
import { passkeysSupported } from './passkeys';
import { useAuthStatus, useLogin, usePasskeyLogin, useTwoFactorLogin } from './queries';

export function LoginPage({ redirect }: { redirect?: string }) {
  const navigate = useNavigate();
  const login = useLogin();
  const twoFactor = useTwoFactorLogin();
  const passkey = usePasskeyLogin();
  const { data: status } = useAuthStatus();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const shake = useAnimationControls();

  // Alleen interne paden volgen na het inloggen.
  const done = () => void navigate({ to: redirect?.startsWith('/') && !redirect.startsWith('//') ? redirect : '/' });
  const fail = (e: unknown) => {
    setError(errorMessage(e));
    void shake.start({ x: [0, -9, 9, -6, 6, -3, 0], transition: { duration: 0.42 } });
  };

  const usePasskey = () => {
    setError(null);
    passkey.mutate(remember, { onSuccess: done, onError: (e) => !isCancelled(e) && fail(e) });
  };

  const submitPassword = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    login.mutate(
      { username, password, remember },
      {
        onSuccess: (result) => {
          if (result.status === 'two-factor') {
            setTicket(result.ticket);
            setPassword('');
          } else done();
        },
        onError: fail,
      },
    );
  };

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (!ticket) return;
    setError(null);
    twoFactor.mutate(
      { ticket, code },
      {
        onSuccess: done,
        onError: (err) => {
          fail(err);
          setCode('');
          // Verlopen aanmelding: terug naar het eerste scherm.
          if (/verlopen/i.test(errorMessage(err))) setTicket(null);
        },
      },
    );
  };

  return (
    <AuthLayout>
      <motion.div animate={shake}>
      <Card className="p-6 sm:p-8">
        <AnimatePresence mode="wait" initial={false}>
          {!ticket ? (
            <motion.form
              key="password"
              onSubmit={submitPassword}
              initial={{ opacity: 0, x: -16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -16 }}
              transition={{ duration: 0.2 }}
              className="space-y-5"
            >
              <div>
                <h1 className="text-[24px] font-semibold tracking-[-0.025em]">Welkom terug</h1>
                <p className="mt-1 text-sm text-muted">Log in op je RawendOS.</p>
              </div>
              <Field
                label="Gebruikersnaam"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoFocus
                required
              />
              <Field
                label="Wachtwoord"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-muted select-none">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="size-4 rounded accent-[var(--accent)]"
                />
                Ingelogd blijven op dit toestel
              </label>
              <ErrorLine message={error} />
              <Button type="submit" variant="primary" size="lg" className="w-full" loading={login.isPending}>
                Inloggen <ArrowRight className="size-4" />
              </Button>
              {status?.passkeys && passkeysSupported() && (
                <Button size="lg" className="w-full" icon={<Fingerprint className="size-5" />} loading={passkey.isPending} onClick={usePasskey}>
                  Face ID of vingerafdruk
                </Button>
              )}
            </motion.form>
          ) : (
            <motion.form
              key="code"
              onSubmit={submitCode}
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 16 }}
              transition={{ duration: 0.2 }}
              className="space-y-5"
            >
              <div>
                <div className="mb-4 grid size-11 place-items-center rounded-2xl bg-accent-soft text-accent">
                  <ShieldCheck className="size-5" />
                </div>
                <h1 className="text-[24px] font-semibold tracking-[-0.025em]">Bevestig dat jij het bent</h1>
                <p className="mt-1 text-sm text-muted">Vul de code uit je authenticator-app in, of een herstelcode.</p>
              </div>
              <Field
                label="Code"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={16}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="[&_input]:text-center [&_input]:font-mono [&_input]:text-lg [&_input]:tracking-[0.35em]"
                required
              />
              <ErrorLine message={error} />
              <Button type="submit" variant="primary" size="lg" className="w-full" loading={twoFactor.isPending}>
                Bevestigen
              </Button>
              <button
                type="button"
                onClick={() => {
                  setTicket(null);
                  setError(null);
                }}
                className="mx-auto flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-fg"
              >
                <ArrowLeft className="size-4" /> Terug
              </button>
            </motion.form>
          )}
        </AnimatePresence>
      </Card>
      </motion.div>
    </AuthLayout>
  );
}

export function ErrorLine({ message }: { message: string | null }) {
  return (
    <AnimatePresence initial={false}>
      {message && (
        <motion.p
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          className="overflow-hidden text-sm text-danger"
          role="alert"
        >
          {message}
        </motion.p>
      )}
    </AnimatePresence>
  );
}

import { Fingerprint, ShieldCheck } from 'lucide-react';
import { useState, useSyncExternalStore, type FormEvent } from 'react';
import type { ConfirmStatus } from '@rawendos/shared';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { api, ApiError, errorMessage } from '@/lib/api';
import { passkeyConfirm, passkeysSupported } from '@/features/auth/passkeys';
import { useAuthStatus, useUser } from '@/features/auth/queries';

/**
 * Gevoelige acties (terminal, herstarten, prullenbak leegmaken) vragen opnieuw je wachtwoord.
 * `withConfirm(fn)` voert fn uit; vraagt de server eerst een bevestiging, dan opent het venster
 * en probeert het daarna opnieuw.
 */
let pending: { resolve: (ok: boolean) => void; reason: string } | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function requestConfirm(reason = 'Bevestig dat jij het bent.'): Promise<boolean> {
  pending?.resolve(false);
  return new Promise((resolve) => {
    pending = { resolve, reason };
    emit();
  });
}

export const isConfirmRequired = (error: unknown) => error instanceof ApiError && error.code === 'confirm_required';

export async function withConfirm<T>(fn: () => Promise<T>, reason?: string): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!isConfirmRequired(error)) throw error;
    if (!(await requestConfirm(reason))) throw new ApiError(0, 'cancelled', 'Geannuleerd.');
    return fn();
  }
}

export const isCancelled = (error: unknown) => error instanceof ApiError && error.code === 'cancelled';

/** Eén keer in de app: toont het venster als er om bevestiging gevraagd wordt. */
export function ConfirmHost() {
  const current = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => pending,
  );
  const user = useUser();
  const { data: status } = useAuthStatus();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const finish = (ok: boolean) => {
    current?.resolve(ok);
    pending = null;
    setPassword('');
    setCode('');
    setError(null);
    emit();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post<ConfirmStatus>('/api/auth/confirm', { password, code: code || undefined });
      finish(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const withPasskey = async () => {
    setError(null);
    try {
      await passkeyConfirm();
      finish(true);
    } catch (err) {
      if (!isCancelled(err)) setError(errorMessage(err));
    }
  };

  return (
    <Dialog open={!!current} onOpenChange={(o) => !o && finish(false)} title="Bevestig dat jij het bent" description={current?.reason}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex items-center gap-3 rounded-2xl bg-accent-soft p-3 text-[13px] text-muted">
          <ShieldCheck className="size-5 shrink-0 text-accent" />
          Dit geldt 30 minuten, en zolang je de terminal gebruikt.
        </div>
        {status?.passkeys && passkeysSupported() && (
          <Button icon={<Fingerprint className="size-4" />} onClick={withPasskey}>
            Face ID of vingerafdruk
          </Button>
        )}
        <Field label="Wachtwoord" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus error={!user.twoFactorEnabled ? error : null} />
        {user.twoFactorEnabled && (
          <Field label="Code uit je authenticator-app" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" error={error} />
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => finish(false)}>
            Annuleren
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!password}>
            Bevestigen
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

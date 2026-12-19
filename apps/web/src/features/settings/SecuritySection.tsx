import { Deck } from '@/components/layout/Deck';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { Copy, Download, Laptop, LogOut, ShieldCheck, Smartphone, Tablet } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { SessionInfo, TwoFactorSetup } from '@rawendos/shared';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { ErrorLine } from '@/features/auth/LoginPage';
import {
  sessionsQuery,
  useDisableTwoFactor,
  useEnableTwoFactor,
  useRevokeOtherSessions,
  useRevokeSession,
  useStartTwoFactor,
  useUser,
} from '@/features/auth/queries';
import { errorMessage } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { PasskeysCard } from './PasskeysCard';

export function SecuritySection() {
  return (
    <Deck className="grid-cols-2 grid-rows-[minmax(0,1fr)_auto]" labels={['Tweestapsverificatie', 'Toestellen', 'Face ID']}>
      <TwoFactorCard />
      <SessionsCard />
      <PasskeysCard className="lg:col-span-2" />
    </Deck>
  );
}

// ---------------------------------------------------------------- 2FA

function TwoFactorCard() {
  const user = useUser();
  const [setupOpen, setSetupOpen] = useState(false);
  const [disableOpen, setDisableOpen] = useState(false);

  return (
    <Card>
      <CardHeader
        icon={<ShieldCheck />}
        title="Tweestapsverificatie"
        description="Bij het inloggen vraagt RawendOS ook een code uit een app op je gsm (bv. Google Authenticator, 2FAS of je wachtwoordkluis)."
        action={user.twoFactorEnabled ? <Badge tone="success" dot>Aan</Badge> : <Badge tone="warning" dot>Uit</Badge>}
      />
      <CardBody>
        {user.twoFactorEnabled ? (
          <Button variant="secondary" onClick={() => setDisableOpen(true)}>
            Uitzetten
          </Button>
        ) : (
          <Button variant="primary" onClick={() => setSetupOpen(true)}>
            Instellen
          </Button>
        )}
      </CardBody>
      <TwoFactorSetupDialog open={setupOpen} onOpenChange={setSetupOpen} />
      <TwoFactorDisableDialog open={disableOpen} onOpenChange={setDisableOpen} />
    </Card>
  );
}

function TwoFactorSetupDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const start = useStartTwoFactor();
  const enable = useEnableTwoFactor();
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const startSetup = start.mutate;
  // Bij elke keer openen een nieuw geheim aanvragen.
  useEffect(() => {
    if (!open) return;
    setSetup(null);
    setCodes(null);
    setCode('');
    setError(null);
    startSetup(undefined, { onSuccess: setSetup, onError: (e) => setError(errorMessage(e)) });
  }, [open, startSetup]);

  const handleOpenChange = (next: boolean) => {
    // Herstelcodes moeten bewaard zijn voor het venster sluit: bevestigen via de knop.
    if (!next && codes) return;
    onOpenChange(next);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    enable.mutate(code.trim(), { onSuccess: (r) => setCodes(r.recoveryCodes), onError: (err) => setError(errorMessage(err)) });
  };

  const finish = () => {
    setCodes(null);
    onOpenChange(false);
    toast.success('Tweestapsverificatie staat aan');
  };

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      title={codes ? 'Bewaar je herstelcodes' : 'Tweestapsverificatie instellen'}
      description={
        codes
          ? 'Ben je je gsm kwijt? Dan log je in met een van deze codes. Elke code werkt één keer. Je ziet ze maar één keer.'
          : 'Scan de QR-code met je authenticator-app en vul daarna de code van 6 cijfers in.'
      }
    >
      <AnimatePresence mode="wait" initial={false}>
        {codes ? (
          <motion.div key="codes" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
            <ol className="grid grid-cols-2 gap-2 rounded-2xl border border-line bg-sunken p-4 font-mono text-[14px] tracking-wide">
              {codes.map((c) => (
                <li key={c} className="text-center text-fg">
                  {c}
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                icon={<Copy className="size-4" />}
                onClick={() => navigator.clipboard.writeText(codes.join('\n')).then(() => toast.success('Gekopieerd'))}
              >
                Kopiëren
              </Button>
              <Button size="sm" icon={<Download className="size-4" />} onClick={() => downloadCodes(codes)}>
                Downloaden
              </Button>
            </div>
            <Button variant="primary" className="w-full" onClick={finish}>
              Ik heb ze veilig bewaard
            </Button>
          </motion.div>
        ) : (
          <motion.form key="scan" onSubmit={submit} className="space-y-4">
            <div className="grid place-items-center rounded-2xl bg-white p-4">
              {setup ? (
                <img src={setup.qrDataUrl} alt="QR-code voor je authenticator-app" className="size-[200px]" />
              ) : (
                <div className="size-[200px] animate-pulse rounded-xl bg-slate-100" />
              )}
            </div>
            {setup && (
              <details className="text-[13px] text-muted">
                <summary className="cursor-pointer select-none">Kan je niet scannen? Typ de sleutel over</summary>
                <code className="mt-2 block rounded-xl bg-sunken p-3 font-mono text-[12.5px] break-all text-fg">{setup.secret}</code>
              </details>
            )}
            <Field
              label="Code uit de app"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              className="[&_input]:text-center [&_input]:font-mono [&_input]:text-lg [&_input]:tracking-[0.35em]"
              required
            />
            <ErrorLine message={error} />
            <Button type="submit" variant="primary" className="w-full" loading={enable.isPending} disabled={!setup || code.length !== 6}>
              Aanzetten
            </Button>
          </motion.form>
        )}
      </AnimatePresence>
    </Dialog>
  );
}

function downloadCodes(codes: string[]) {
  const text = `RawendOS herstelcodes (${new Date().toLocaleDateString('nl-BE')})\nElke code werkt één keer.\n\n${codes.join('\n')}\n`;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: 'rawendos-herstelcodes.txt' });
  a.click();
  URL.revokeObjectURL(url);
}

function TwoFactorDisableDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const disable = useDisableTwoFactor();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    disable.mutate(
      { password, code },
      {
        onSuccess: () => {
          onOpenChange(false);
          setPassword('');
          setCode('');
          toast.info('Tweestapsverificatie staat uit');
        },
        onError: (err) => setError(errorMessage(err)),
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Tweestapsverificatie uitzetten"
      description="Je account is daarna alleen nog met je wachtwoord beveiligd."
    >
      <form onSubmit={submit} className="space-y-4">
        <Field label="Wachtwoord" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <Field label="Code uit de app of herstelcode" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />
        <ErrorLine message={error} />
        <Button type="submit" variant="danger" className="w-full" loading={disable.isPending}>
          Uitzetten
        </Button>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- toestellen

function deviceIcon(label: string) {
  if (/iPhone|Android/.test(label)) return Smartphone;
  if (/iPad/.test(label)) return Tablet;
  return Laptop;
}

function SessionsCard() {
  const { data: sessions, isLoading } = useQuery(sessionsQuery);
  const revoke = useRevokeSession();
  const revokeOthers = useRevokeOtherSessions();
  const others = sessions?.filter((s) => !s.current).length ?? 0;
  // Via https hoort hier een adres van internet of thuis te staan, niet dat van Docker zelf.
  const masked = window.location.protocol === 'https:' && /^172\.(1[6-9]|2\d|3[01])\./.test(sessions?.find((s) => s.current)?.ip ?? '');

  return (
    <Card>
      <CardHeader
        icon={<Laptop />}
        tone="blue"
        title="Ingelogde toestellen"
        description="Herken je een toestel niet? Log het dan uit en wijzig je wachtwoord."
        action={
          others > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              loading={revokeOthers.isPending}
              onClick={() => revokeOthers.mutate(undefined, { onSuccess: () => toast.success('Andere toestellen uitgelogd') })}
            >
              Alle andere uitloggen
            </Button>
          ) : undefined
        }
      />
      <CardBody>
        {masked && (
          <p className="mb-2 rounded-2xl bg-warning/10 p-3 text-[12.5px] leading-relaxed text-warning">
            RawendOS ziet hier het adres van Docker in plaats van dat van jou. Daardoor blokkeren foute pogingen iedereen tegelijk. Meestal komt dit door IPv6 in Docker.
          </p>
        )}
        <ul className="divide-y divide-line">
          {isLoading &&
            [0, 1].map((i) => (
              <li key={i} className="flex items-center gap-3 py-3">
                <div className="size-10 animate-pulse rounded-xl bg-sunken" />
                <div className="h-4 w-40 animate-pulse rounded bg-sunken" />
              </li>
            ))}
          <AnimatePresence initial={false}>
            {sessions?.map((s: SessionInfo) => {
              const Icon = deviceIcon(s.label);
              return (
                <motion.li
                  key={s.id}
                  layout
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0, height: 0 }}
                  className="flex items-center gap-3 py-3"
                >
                  <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-sunken text-muted">
                    <Icon className="size-[18px]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-[14px] font-medium text-fg">
                      <span className="truncate">{s.label}</span>
                      {s.current && <Badge tone="success">dit toestel</Badge>}
                    </p>
                    <p className="truncate text-[12.5px] text-subtle">
                      {s.ip || 'onbekend IP'} · actief {relativeTime(s.lastSeenAt)}
                    </p>
                  </div>
                  {!s.current && (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`${s.label} uitloggen`}
                      onClick={() => revoke.mutate(s.id, { onSuccess: () => toast.success(`${s.label} is uitgelogd`) })}
                    >
                      <LogOut className="size-4" />
                    </Button>
                  )}
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      </CardBody>
    </Card>
  );
}

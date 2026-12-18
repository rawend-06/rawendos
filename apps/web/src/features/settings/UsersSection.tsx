import * as Menu from '@radix-ui/react-dropdown-menu';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Crown, Ellipsis, KeyRound, LogIn, LogOut, ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { canManageUser, createUserSchema, roleLabels, type ManagedUser, type Role } from '@rawendos/shared';
import { Deck } from '@/components/layout/Deck';
import { Avatar } from '@/components/layout/Sidebar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { toast } from '@/components/ui/Toaster';
import { isCancelled, withConfirm } from '@/features/admin/confirm';
import { openAccount, useUser } from '@/features/auth/queries';
import { api, errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { relativeTime } from '@/lib/format';

const usersKey = ['users'];

const roleInfo: Record<Role, string> = {
  admin: 'Mag alles op de server en beheert gewone gebruikers, maar geen andere beheerders.',
  user: 'Alleen de persoonlijke onderdelen, zoals agenda, taken en notities. Ziet niets van de server.',
};
const ownerInfo = 'Het eerste account. Gaat als enige over de andere beheerders, en niemand anders kan dit account aanpassen.';

/** Alleen zichtbaar voor de beheerder. */
export function UsersSection() {
  const me = useUser();
  const qc = useQueryClient();
  const { data: users, isLoading } = useQuery({ queryKey: usersKey, queryFn: () => api.get<ManagedUser[]>('/api/users') });
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<ManagedUser | null>(null);
  const [deleting, setDeleting] = useState<ManagedUser | null>(null);

  const done = (message: string) => () => {
    void qc.invalidateQueries({ queryKey: usersKey });
    toast.success(message);
  };
  const fail = (error: unknown) => toast.error(errorMessage(error));

  const setRole = useMutation({
    mutationFn: ({ id, role }: { id: number; role: Role }) => api.patch(`/api/users/${id}`, { role }),
    onSuccess: done('Rol aangepast.'),
    onError: fail,
  });
  const open = useMutation({
    mutationFn: (u: ManagedUser) => withConfirm(() => openAccount(u.id), `Je opent het account van ${u.displayName}.`),
    onError: (e) => !isCancelled(e) && fail(e),
  });
  const signOut = useMutation({ mutationFn: (id: number) => api.post(`/api/users/${id}/sign-out`), onSuccess: done('Overal uitgelogd.'), onError: fail });
  const remove = useMutation({
    mutationFn: (id: number) => api.delete(`/api/users/${id}`),
    onSuccess: () => {
      setDeleting(null);
      done('Gebruiker verwijderd.')();
    },
    onError: fail,
  });

  return (
    <>
      <Deck className="grid-cols-1 grid-rows-[minmax(0,1fr)_auto]" labels={['Gebruikers', 'Rollen']}>
        <Card>
          <CardHeader
            icon={<Users />}
            tone="indigo"
            title="Gebruikers"
            description="Wie kan inloggen op RawendOS, en wat mag die."
            action={
              <Button variant="primary" size="sm" icon={<UserPlus className="size-4" />} onClick={() => setCreating(true)}>
                <span className="max-sm:hidden">Gebruiker toevoegen</span>
                <span className="sm:hidden">Nieuw</span>
              </Button>
            }
          />
          <CardBody>
            {isLoading ? (
              <div className="h-24 animate-pulse rounded-2xl bg-sunken" />
            ) : (
              <ul className="divide-y divide-line">
                {users?.map((u) => {
                  const self = u.id === me.id;
                  return (
                    <li key={u.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                      <Avatar name={u.displayName} size={38} />
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 text-[14px] font-medium">
                          <span className="truncate">{u.displayName}</span>
                          {u.owner ? (
                            <Badge tone="accent">
                              <Crown className="size-3" /> Eigenaar
                            </Badge>
                          ) : (
                            <Badge tone={u.role === 'admin' ? 'accent' : 'neutral'}>{roleLabels[u.role]}</Badge>
                          )}
                          {self && <Badge>jij</Badge>}
                          {u.twoFactorEnabled && (
                            <span className="flex items-center gap-1 text-[11.5px] text-success">
                              <ShieldCheck className="size-3.5" /> 2FA
                            </span>
                          )}
                        </p>
                        <p className="truncate text-[12px] text-subtle">
                          @{u.username} · {u.lastSeenAt ? `actief ${relativeTime(u.lastSeenAt)}` : 'nu nergens ingelogd'}
                          {u.sessions > 0 && ` · ${u.sessions} ${u.sessions === 1 ? 'toestel' : 'toestellen'}`}
                        </p>
                      </div>
                      {!self && u.role === 'user' && (
                        <Button size="sm" icon={<LogIn className="size-4" />} loading={open.isPending && open.variables.id === u.id} onClick={() => open.mutate(u)} aria-label={`Account van ${u.displayName} openen`}>
                          Openen
                        </Button>
                      )}
                      {canManageUser(me, u) && (
                        <Menu.Root>
                          <Menu.Trigger className="grid size-9 shrink-0 place-items-center rounded-xl text-subtle hover:bg-sunken hover:text-fg" aria-label={`Acties voor ${u.displayName}`}>
                            <Ellipsis className="size-4" />
                          </Menu.Trigger>
                          <Menu.Portal>
                            <Menu.Content align="end" sideOffset={6} className="glass-strong z-50 w-64 rounded-2xl p-1.5 data-[state=open]:animate-[menu-in_160ms_cubic-bezier(0.2,0.8,0.2,1)]">
                              {me.owner && (
                                <Item
                                  icon={<ShieldCheck />}
                                  onSelect={() => setRole.mutate({ id: u.id, role: u.role === 'admin' ? 'user' : 'admin' })}
                                >
                                  {u.role === 'admin' ? 'Maak gebruiker' : 'Maak beheerder'}
                                </Item>
                              )}
                              <Item icon={<KeyRound />} onSelect={() => setResetting(u)}>
                                Nieuw wachtwoord instellen
                              </Item>
                              <Item icon={<LogOut />} onSelect={() => signOut.mutate(u.id)} disabled={u.sessions === 0}>
                                Overal uitloggen
                              </Item>
                              <Menu.Separator className="mx-1 my-1 h-px bg-line" />
                              <Item icon={<Trash2 />} onSelect={() => setDeleting(u)} danger>
                                Verwijderen
                              </Item>
                            </Menu.Content>
                          </Menu.Portal>
                        </Menu.Root>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Wat mag welke rol?" />
          <CardBody className="grid gap-2 pt-3 sm:grid-cols-3">
            {[
              ['Eigenaar', ownerInfo],
              [roleLabels.admin, roleInfo.admin],
              [roleLabels.user, roleInfo.user],
            ].map(([label, info]) => (
              <div key={label} className="rounded-2xl border border-line bg-sunken p-3.5">
                <p className="text-[13.5px] font-semibold">{label}</p>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{info}</p>
              </div>
            ))}
          </CardBody>
        </Card>
      </Deck>

      <CreateUserDialog open={creating} onOpenChange={setCreating} onCreated={done('Gebruiker toegevoegd.')} />
      <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />
      <Dialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`${deleting?.displayName ?? ''} verwijderen?`}
        description="Het account en alle gegevens ervan (meldingen, indeling, toestellen) verdwijnen. Dit kan je niet ongedaan maken."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeleting(null)}>
            Annuleren
          </Button>
          <Button variant="danger" loading={remove.isPending} onClick={() => deleting && remove.mutate(deleting.id)}>
            Verwijderen
          </Button>
        </div>
      </Dialog>
    </>
  );
}

function Item({ icon, children, onSelect, danger, disabled }: { icon: React.ReactNode; children: React.ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <Menu.Item
      onSelect={onSelect}
      disabled={disabled}
      className={cn(
        'flex h-9 cursor-pointer items-center gap-2.5 rounded-xl px-3 text-[13.5px] outline-none data-[disabled]:cursor-default data-[disabled]:opacity-40 [&_svg]:size-4',
        danger ? 'text-danger data-[highlighted]:bg-danger/10' : 'text-muted data-[highlighted]:bg-sunken data-[highlighted]:text-fg',
      )}
    >
      {icon}
      {children}
    </Menu.Item>
  );
}

function CreateUserDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: () => void }) {
  const me = useUser();
  const [form, setForm] = useState({ displayName: '', username: '', password: '', role: 'user' as Role });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () => api.post('/api/users', form),
    onSuccess: () => {
      onCreated();
      onOpenChange(false);
      setForm({ displayName: '', username: '', password: '', role: 'user' });
    },
    onError: (error) => setErrors({ form: errorMessage(error) }),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const result = createUserSchema.safeParse(form);
    if (!result.success) {
      setErrors(Object.fromEntries(result.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setErrors({});
    create.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Gebruiker toevoegen" description="Geef het wachtwoord daarna zelf door. De gebruiker kan het later wijzigen.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Naam" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} error={errors.displayName} autoComplete="off" />
        <Field label="Gebruikersnaam" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} error={errors.username} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        <Field label="Wachtwoord" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} error={errors.password} hint="Minstens 10 tekens." autoComplete="new-password" />
        {/* Alleen de eigenaar kan beheerders toevoegen. */}
        {me.owner && (
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-medium text-muted">Rol</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(['user', 'admin'] as const).map((r) => (
                <label
                  key={r}
                  className={cn('cursor-pointer rounded-2xl border p-3 transition-colors', form.role === r ? 'border-accent/50 bg-accent-soft' : 'border-line bg-sunken hover:border-line-strong')}
                >
                  <input type="radio" name="role" value={r} checked={form.role === r} onChange={() => setForm({ ...form, role: r })} className="sr-only" />
                  <span className="text-[13.5px] font-semibold">{roleLabels[r]}</span>
                  <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">{roleInfo[r]}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {errors.form && <p className="text-[13px] text-danger">{errors.form}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Annuleren
          </Button>
          <Button type="submit" variant="primary" loading={create.isPending}>
            Toevoegen
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: ManagedUser | null; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const reset = useMutation({
    mutationFn: () => api.post(`/api/users/${user!.id}/password`, { password }),
    onSuccess: () => {
      toast.success('Nieuw wachtwoord ingesteld. De gebruiker is overal uitgelogd.');
      setPassword('');
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Dialog open={!!user} onOpenChange={(o) => !o && onClose()} title={`Nieuw wachtwoord voor ${user?.displayName ?? ''}`} description="Alle toestellen van deze gebruiker worden uitgelogd.">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (password.length < 10) return setError('Minstens 10 tekens');
          setError(null);
          reset.mutate();
        }}
      >
        <Field label="Nieuw wachtwoord" type="password" value={password} onChange={(e) => setPassword(e.target.value)} error={error} autoComplete="new-password" />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Annuleren
          </Button>
          <Button type="submit" variant="primary" loading={reset.isPending}>
            Instellen
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

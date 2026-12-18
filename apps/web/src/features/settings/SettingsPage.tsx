import { motion } from 'motion/react';
import { useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { cn } from '@/lib/cn';
import { AccountSection } from './AccountSection';
import { AppearanceSection } from './AppearanceSection';
import { PersonalSection } from './PersonalSection';
import { SecuritySection } from './SecuritySection';
import { UsersSection } from './UsersSection';
import { useActor, useUser } from '@/features/auth/queries';

const allTabs = [
  { id: 'account', label: 'Account' },
  { id: 'security', label: 'Beveiliging' },
  { id: 'users', label: 'Gebruikers', admin: true },
  { id: 'personal', label: 'Agenda en dag' },
  { id: 'appearance', label: 'Weergave en app' },
] as const;
type TabId = (typeof allTabs)[number]['id'];

export function SettingsPage() {
  const [tab, setTab] = useState<TabId>('account');
  const { role } = useUser();
  const actor = useActor();
  // Wachtwoord, 2FA en toestellen blijven van de gebruiker zelf.
  const tabs = allTabs.filter((t) => (!('admin' in t) || role === 'admin') && !(actor && t.id === 'security'));

  return (
    <>
      <PageHeader title="Instellingen" description={role === 'admin' ? 'Je account, beveiliging, gebruikers, agenda en thema.' : 'Je account, beveiliging, toestellen, agenda en thema.'} />
      <div className="mb-3 inline-flex max-w-full shrink-0 self-start overflow-x-auto rounded-full bg-sunken p-1 [scrollbar-width:none]" role="tablist" aria-label="Instellingen">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'relative h-8 shrink-0 rounded-full px-4 text-[13px] font-medium transition-colors',
              tab === t.id ? 'text-white' : 'text-muted hover:text-fg',
            )}
          >
            {tab === t.id && (
              <motion.span
                layoutId="settings-tab"
                className="bg-brand absolute inset-0 rounded-full shadow-[0_6px_14px_-8px_var(--accent)]"
                transition={{ type: 'spring', stiffness: 500, damping: 38 }}
              />
            )}
            <span className="relative">{t.label}</span>
          </button>
        ))}
      </div>

      <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22 }} role="tabpanel" className="flex min-h-0 flex-1 flex-col">
        {tab === 'account' && <AccountSection />}
        {tab === 'security' && <SecuritySection />}
        {tab === 'users' && role === 'admin' && <UsersSection />}
        {tab === 'personal' && <PersonalSection />}
        {tab === 'appearance' && <AppearanceSection />}
      </motion.div>
    </>
  );
}

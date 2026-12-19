import { motion } from 'motion/react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { PageHeader } from '@/components/layout/PageHeader';
import { cn } from '@/lib/cn';
import { useActiveTabInView } from '@/lib/useActiveTabInView';
import { AccountSection } from './AccountSection';
import { AppearanceSection } from './AppearanceSection';
import { NotificationsSection } from './NotificationsSection';
import { PersonalSection } from './PersonalSection';
import { PhoneSection } from './PhoneSection';
import { SecuritySection } from './SecuritySection';
import { settingsTabs, type SettingsTab } from './tabs';
import { UsersSection } from './UsersSection';
import { useActor, useUser } from '@/features/auth/queries';

export function SettingsPage() {
  const navigate = useNavigate();
  const search = useSearch({ from: '/app/instellingen' });
  const { role } = useUser();
  const actor = useActor();
  // Wachtwoorden, passkeys en toestellen blijven van de gebruiker zelf.
  const tabs = settingsTabs.filter((t) => (!('admin' in t) || role === 'admin') && !(actor && 'own' in t));
  const tab = tabs.find((t) => t.id === search.tab)?.id ?? 'account';
  const setTab = (id: SettingsTab) => void navigate({ to: '/instellingen', search: { tab: id }, replace: true });

  const bar = useActiveTabInView(tab);

  return (
    <>
      <PageHeader title="Instellingen" description={role === 'admin' ? 'Je account, beveiliging, gebruikers, meldingen, gsm en thema.' : 'Je account, beveiliging, meldingen, gsm en thema.'} />
      <div ref={bar} className="mb-3 inline-flex max-w-full shrink-0 self-start overflow-x-auto rounded-full bg-sunken p-1 [scrollbar-width:none]" role="tablist" aria-label="Instellingen">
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
        {tab === 'notifications' && <NotificationsSection />}
        {tab === 'phone' && <PhoneSection />}
        {tab === 'personal' && <PersonalSection />}
        {tab === 'appearance' && <AppearanceSection />}
      </motion.div>
    </>
  );
}

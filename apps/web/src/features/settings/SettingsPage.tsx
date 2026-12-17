import { motion } from 'motion/react';
import { useState } from 'react';
import { PageHeader } from '@/components/layout/PageHeader';
import { cn } from '@/lib/cn';
import { AccountSection } from './AccountSection';
import { AppearanceSection } from './AppearanceSection';
import { SecuritySection } from './SecuritySection';

const tabs = [
  { id: 'account', label: 'Account' },
  { id: 'security', label: 'Beveiliging' },
  { id: 'appearance', label: 'Weergave en app' },
] as const;
type TabId = (typeof tabs)[number]['id'];

export function SettingsPage() {
  const [tab, setTab] = useState<TabId>('account');

  return (
    <>
      <PageHeader title="Instellingen" description="Je account, beveiliging, ingelogde toestellen en thema." />
      <div className="glass mb-4 inline-flex rounded-2xl p-1" role="tablist" aria-label="Instellingen">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'relative h-9 rounded-xl px-4 text-[13.5px] font-medium transition-colors',
              tab === t.id ? 'text-fg' : 'text-muted hover:text-fg',
            )}
          >
            {tab === t.id && (
              <motion.span
                layoutId="settings-tab"
                className="absolute inset-0 rounded-xl bg-surface-2 shadow-[inset_0_1px_0_var(--highlight),0_2px_8px_-2px_hsl(var(--shadow-color)/0.25)]"
                transition={{ type: 'spring', stiffness: 500, damping: 38 }}
              />
            )}
            <span className="relative">{t.label}</span>
          </button>
        ))}
      </div>

      <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22 }} role="tabpanel">
        {tab === 'account' && <AccountSection />}
        {tab === 'security' && <SecuritySection />}
        {tab === 'appearance' && <AppearanceSection />}
      </motion.div>
    </>
  );
}

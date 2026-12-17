import { motion } from 'motion/react';
import { Check } from 'lucide-react';
import type { NavItem } from '@/app/nav';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';

/** Pagina voor onderdelen die in een latere fase gebouwd worden. */
export function ComingSoonPage({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <>
      <PageHeader title={item.label} description={item.description} actions={<Badge tone="accent">Komt in fase {item.phase}</Badge>} />
      <Card className="relative overflow-hidden p-6 sm:p-10">
        <div className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full bg-[radial-gradient(circle,var(--bg-glow-1),transparent_70%)]" />
        <div className="relative flex flex-col gap-8 sm:flex-row sm:items-center">
          <motion.div
            initial={{ scale: 0.85, rotate: -6, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 20 }}
            className="grid size-20 shrink-0 place-items-center rounded-[26px] bg-[linear-gradient(135deg,var(--accent),var(--accent-2))] text-white shadow-[0_18px_40px_-16px_var(--accent)]"
          >
            <Icon className="size-9" />
          </motion.div>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold tracking-[-0.015em]">Wat je hier straks kan</h2>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {item.features.map((f, i) => (
                <motion.li
                  key={f}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.08 + i * 0.04 }}
                  className="flex items-center gap-2.5 text-[14px] text-muted"
                >
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-accent-soft text-accent">
                    <Check className="size-3" strokeWidth={3} />
                  </span>
                  {f}
                </motion.li>
              ))}
            </ul>
          </div>
        </div>
      </Card>
    </>
  );
}

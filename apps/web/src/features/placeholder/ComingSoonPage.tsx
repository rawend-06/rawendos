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
      <Card className="flex-1 justify-center overflow-y-auto p-5 sm:p-10">
        {/* gekleurde gloed in de kleur van het onderdeel */}
        <div className="pointer-events-none absolute -top-32 -right-24 size-96 rounded-full bg-[radial-gradient(circle,color-mix(in_oklab,var(--accent)_28%,transparent),transparent_70%)] blur-2xl" />
        <div className="pointer-events-none absolute -bottom-40 -left-20 size-80 rounded-full bg-[radial-gradient(circle,color-mix(in_oklab,var(--accent-2)_20%,transparent),transparent_70%)] blur-2xl" />
        <div className="relative flex flex-col gap-8 sm:flex-row sm:items-center">
          <motion.div
            initial={{ scale: 0.85, rotate: -8, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 20 }}
            className="tile grid size-24 shrink-0 place-items-center rounded-[30px]"
          >
            <Icon className="size-11" />
          </motion.div>
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-semibold tracking-[-0.02em]">Wat je hier straks kan</h2>
            <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
              {item.features.map((f, i) => (
                <motion.li
                  key={f}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.08 + i * 0.04 }}
                  className="flex items-center gap-3 glass-tile rounded-2xl px-3.5 py-3 text-[14px] text-fg"
                >
                  <span className="tile-soft grid size-6 shrink-0 place-items-center rounded-full">
                    <Check className="size-3.5" strokeWidth={3} />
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

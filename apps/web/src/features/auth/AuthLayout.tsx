import { motion } from 'motion/react';
import { CalendarDays, Globe, Server, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Logo, LogoMark } from '@/components/brand/LogoMark';
import { Tile, type Tone } from '@/components/ui/Tile';
import { OrbitScene, type OrbitNode } from '@/components/visual/OrbitScene';

const decorativeNodes: OrbitNode[] = [
  { id: 'a', angle: 20, ring: 0, tone: 'accent' },
  { id: 'b', angle: 200, ring: 0, tone: 'success' },
  { id: 'c', angle: 110, ring: 1, tone: 'accent' },
  { id: 'd', angle: 300, ring: 1, tone: 'success' },
  { id: 'e', angle: 60, ring: 2, tone: 'accent' },
  { id: 'f', angle: 170, ring: 2, tone: 'warning' },
  { id: 'g', angle: 250, ring: 2, tone: 'success' },
];

const highlights: { icon: ReactNode; tone: Tone; label: string }[] = [
  { icon: <Server />, tone: 'blue', label: 'Server live' },
  { icon: <Globe />, tone: 'blue', label: 'Je websites' },
  { icon: <CalendarDays />, tone: 'blue', label: 'Agenda en taken' },
  { icon: <ShieldCheck />, tone: 'blue', label: 'Veilig met 2FA' },
];

/** Gedeelde opmaak voor inloggen en het eerste account: merk links, formulier rechts. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-between lg:p-12">
        <Logo size={40} />
        <div className="relative mx-auto w-full max-w-[min(480px,48dvh)]">
          <OrbitScene nodes={decorativeNodes} center={<LogoMark size={76} />} />
        </div>
        <div className="max-w-lg">
          <p className="text-[34px] leading-[1.1] font-bold tracking-[-0.035em] text-fg">
            Je server, je sites en je dag.
            <br />
            <span className="text-gradient">Eén cockpit.</span>
          </p>
          <ul className="mt-6 flex flex-wrap gap-2">
            {highlights.map((h, i) => (
              <motion.li
                key={h.label}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.3 + i * 0.07 }}
                className="glass flex items-center gap-2 rounded-full py-1.5 pr-3.5 pl-1.5 text-[13px] font-medium text-fg"
              >
                <Tile tone={h.tone} size={26}>
                  {h.icon}
                </Tile>
                {h.label}
              </motion.li>
            ))}
          </ul>
        </div>
      </section>

      <section className="flex items-center justify-center p-5 sm:p-8">
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.2, 0.8, 0.2, 1] }}
          className="w-full max-w-[420px]"
        >
          <div className="mb-8 flex justify-center lg:hidden">
            <Logo size={40} />
          </div>
          {children}
        </motion.div>
      </section>
    </div>
  );
}

import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { Logo, LogoMark } from '@/components/brand/LogoMark';
import { OrbitScene, type OrbitNode } from '@/components/visual/OrbitScene';

const decorativeNodes: OrbitNode[] = [
  { id: 'a', angle: 20, ring: 0, tone: 'accent' },
  { id: 'b', angle: 200, ring: 0, tone: 'success' },
  { id: 'c', angle: 110, ring: 1, tone: 'accent' },
  { id: 'd', angle: 300, ring: 1, tone: 'success' },
  { id: 'e', angle: 60, ring: 2, tone: 'accent' },
  { id: 'f', angle: 170, ring: 2, tone: 'muted' },
  { id: 'g', angle: 250, ring: 2, tone: 'success' },
];

/** Gedeelde opmaak voor inloggen en het eerste account: merk links, formulier rechts. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-between lg:p-12">
        <Logo size={40} />
        <div className="relative mx-auto w-full max-w-[520px]">
          <OrbitScene nodes={decorativeNodes} center={<LogoMark size={72} />} />
        </div>
        <div className="max-w-md">
          <p className="text-[26px] leading-tight font-semibold tracking-[-0.025em] text-fg">
            Je server, je sites en je dag. <span className="text-gradient">Eén cockpit.</span>
          </p>
          <p className="mt-2 text-sm text-muted">paneel.example.com</p>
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

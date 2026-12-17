import * as RadixDialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useMediaQuery } from '@/lib/use-media-query';

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Verbergt titel en sluitknop (bv. voor de zoekbalk). */
  bare?: boolean;
  /** Plaats op het scherm: midden of hoger (zoekvenster). */
  position?: 'center' | 'top';
}

/**
 * Venster dat vloeiend opent. Op gsm schuift het van onderen open als een blad.
 */
export function Dialog({ open, onOpenChange, title, description, children, className, bare, position = 'center' }: DialogProps) {
  const mobile = useMediaQuery('(max-width: 639px)');

  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <RadixDialog.Portal forceMount>
            <RadixDialog.Overlay asChild forceMount>
              <motion.div
                className="fixed inset-0 z-50 bg-[rgb(4_7_15/0.45)] backdrop-blur-[3px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              />
            </RadixDialog.Overlay>
            <RadixDialog.Content asChild forceMount {...(description ? {} : { 'aria-describedby': undefined })}>
              <motion.div
                className={cn(
                  'glass-strong fixed z-50 flex flex-col overflow-hidden outline-none',
                  mobile
                    ? 'inset-x-0 bottom-0 max-h-[88dvh] rounded-t-[28px] safe-bottom'
                    : cn(
                        'left-1/2 w-[min(92vw,30rem)] -translate-x-1/2 rounded-3xl',
                        position === 'top' ? 'top-[12vh] max-h-[70vh]' : 'top-1/2 max-h-[85vh] -translate-y-1/2',
                      ),
                  className,
                )}
                initial={mobile ? { y: '100%' } : { opacity: 0, scale: 0.96, y: position === 'top' ? -8 : 8 }}
                animate={mobile ? { y: 0 } : { opacity: 1, scale: 1, y: 0 }}
                exit={mobile ? { y: '100%' } : { opacity: 0, scale: 0.97, y: 4 }}
                transition={mobile ? { type: 'spring', damping: 32, stiffness: 340 } : { duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
              >
                {mobile && <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-line-strong" aria-hidden />}
                {bare ? (
                  <>
                    <RadixDialog.Title className="sr-only">{title}</RadixDialog.Title>
                    {description && <RadixDialog.Description className="sr-only">{description}</RadixDialog.Description>}
                    {children}
                  </>
                ) : (
                  <>
                    <div className="flex items-start gap-3 px-6 pt-5">
                      <div className="min-w-0 flex-1">
                        <RadixDialog.Title className="text-[17px] font-semibold tracking-[-0.015em]">{title}</RadixDialog.Title>
                        {description && (
                          <RadixDialog.Description className="mt-1 text-[13.5px] leading-relaxed text-muted">
                            {description}
                          </RadixDialog.Description>
                        )}
                      </div>
                      <RadixDialog.Close
                        className="-mr-2 grid size-9 place-items-center rounded-xl text-subtle transition-colors hover:bg-sunken hover:text-fg"
                        aria-label="Sluiten"
                      >
                        <X className="size-[18px]" />
                      </RadixDialog.Close>
                    </div>
                    <div className="overflow-y-auto px-6 pt-4 pb-6">{children}</div>
                  </>
                )}
              </motion.div>
            </RadixDialog.Content>
          </RadixDialog.Portal>
        )}
      </AnimatePresence>
    </RadixDialog.Root>
  );
}

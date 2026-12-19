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
                className="fixed inset-0 z-50 bg-[rgb(6_4_16/0.62)]"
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
                    ? 'inset-x-0 bottom-[var(--keyboard,0px)] max-h-[calc(92dvh-var(--keyboard,0px))] rounded-t-[20px] border-x-0 border-b-0 safe-bottom'
                    : cn(
                        // Centreren met marges: met translate(-50%) staat het venster op halve pixels en wordt de tekst wazig.
                        'inset-x-0 mx-auto w-[min(92vw,30rem)] rounded-[20px]',
                        position === 'top' ? 'top-[12vh] max-h-[70vh]' : 'inset-y-0 my-auto h-fit max-h-[85vh]',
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
                    <div className="flex items-start gap-3 px-5 pt-4 sm:px-6 sm:pt-5">
                      <div className="min-w-0 flex-1">
                        <RadixDialog.Title className="text-[17px] font-semibold tracking-[-0.015em]">{title}</RadixDialog.Title>
                        {description && (
                          <RadixDialog.Description className="mt-1 text-[13.5px] leading-relaxed text-muted">
                            {description}
                          </RadixDialog.Description>
                        )}
                      </div>
                      <RadixDialog.Close
                        className="-mr-2 grid size-10 place-items-center lg:size-9 rounded-xl text-subtle transition-colors hover:bg-sunken hover:text-fg"
                        aria-label="Sluiten"
                      >
                        <X className="size-[18px]" />
                      </RadixDialog.Close>
                    </div>
                    <div className="overflow-y-auto overscroll-contain px-5 pt-4 pb-5 sm:px-6 sm:pb-6">{children}</div>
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

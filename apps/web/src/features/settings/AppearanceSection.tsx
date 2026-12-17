import { Deck } from '@/components/layout/Deck';
import { motion } from 'motion/react';
import { Check, Download, Monitor, Moon, Share, SquarePlus, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTheme, type ThemePreference } from '@/app/theme';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { cn } from '@/lib/cn';

const options: { id: ThemePreference; label: string; icon: typeof Sun }[] = [
  { id: 'light', label: 'Licht', icon: Sun },
  { id: 'dark', label: 'Donker', icon: Moon },
  { id: 'system', label: 'Zoals het toestel', icon: Monitor },
];

export function AppearanceSection() {
  const { preference, setPreference } = useTheme();
  return (
    <Deck className="grid-cols-2 grid-rows-1" labels={['Thema', 'App']}>
      <Card>
        <CardHeader title="Thema" description="Zoals het toestel volgt automatisch licht of donker van je gsm of laptop." />
        <CardBody className="grid grid-cols-3 gap-2.5">
          {options.map((o) => {
            const active = preference === o.id;
            return (
              <button
                key={o.id}
                type="button"
                onClick={() => setPreference(o.id)}
                className={cn(
                  'group relative overflow-hidden rounded-2xl border p-2 text-left transition-[border-color,transform] duration-200 active:scale-[0.98]',
                  active ? 'border-accent shadow-[0_0_0_3px_var(--accent-soft)]' : 'border-line hover:border-line-strong',
                )}
                aria-pressed={active}
              >
                <ThemePreview kind={o.id} />
                <span className="mt-2 flex items-center gap-1.5 px-1 text-[13px] font-medium text-fg">
                  <o.icon className="size-3.5 text-muted" />
                  <span className="truncate">{o.label}</span>
                </span>
                {active && (
                  <motion.span
                    layoutId="theme-check"
                    className="absolute top-3 right-3 grid size-5 place-items-center rounded-full bg-accent text-white"
                  >
                    <Check className="size-3" strokeWidth={3} />
                  </motion.span>
                )}
              </button>
            );
          })}
        </CardBody>
      </Card>
      <InstallCard />
    </Deck>
  );
}

function ThemePreview({ kind }: { kind: ThemePreference }) {
  const panel = (dark: boolean) => (
    <div className={cn('flex h-full gap-1 p-1.5', dark ? 'bg-[#0b1020]' : 'bg-[#e9eefb]')}>
      <div className={cn('w-1/4 rounded-md', dark ? 'bg-white/8' : 'bg-white/90')} />
      <div className="flex flex-1 flex-col gap-1">
        <div className={cn('h-2 rounded', dark ? 'bg-white/8' : 'bg-white/90')} />
        <div className={cn('flex-1 rounded-md', dark ? 'bg-white/6' : 'bg-white/80')}>
          <div className="m-1 h-1.5 w-1/2 rounded-full bg-[#5b7fff]" />
        </div>
      </div>
    </div>
  );
  return (
    <div className="aspect-[4/3] overflow-hidden rounded-xl border border-line">
      {kind === 'system' ? (
        <div className="relative h-full">
          {panel(false)}
          <div className="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">{panel(true)}</div>
        </div>
      ) : (
        panel(kind === 'dark')
      )}
    </div>
  );
}

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Installeren als app op het beginscherm (PWA). */
function InstallCard() {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const installed = typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches;
  const ios = /iPhone|iPad/.test(navigator.userAgent);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  return (
    <Card>
      <CardHeader
        icon={<Download />}
        tone="cyan"
        title="Als app installeren"
        description="Zet RawendOS op het beginscherm van je gsm of laptop. Het opent dan als een echte app, zonder adresbalk."
        action={installed ? <Badge tone="success" dot>Geïnstalleerd</Badge> : undefined}
      />
      <CardBody>
        {installed ? (
          <p className="text-sm text-muted">Je gebruikt RawendOS nu als app.</p>
        ) : prompt ? (
          <Button
            variant="primary"
            icon={<Download className="size-4" />}
            onClick={async () => {
              await prompt.prompt();
              setPrompt(null);
            }}
          >
            Installeren
          </Button>
        ) : ios ? (
          <ol className="space-y-2 text-sm text-muted">
            <li className="flex items-center gap-2">
              1. Tik in Safari op <Share className="size-4 text-accent" /> <b className="font-medium text-fg">Deel</b>
            </li>
            <li className="flex items-center gap-2">
              2. Kies <SquarePlus className="size-4 text-accent" /> <b className="font-medium text-fg">Zet op beginscherm</b>
            </li>
          </ol>
        ) : (
          <p className="text-sm text-muted">
            Open het menu van je browser en kies <b className="font-medium text-fg">App installeren</b> of{' '}
            <b className="font-medium text-fg">Toevoegen aan startscherm</b>.
          </p>
        )}
      </CardBody>
    </Card>
  );
}

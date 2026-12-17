import { Link } from '@tanstack/react-router';
import { motion } from 'motion/react';
import { ArrowUpRight, Check, Server } from 'lucide-react';
import { navItems } from '@/app/nav';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge, Kbd } from '@/components/ui/Badge';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { OrbitScene, type OrbitNode } from '@/components/visual/OrbitScene';
import { useUser } from '@/features/auth/queries';
import { cn } from '@/lib/cn';
import { greeting, longDate } from '@/lib/format';

// Plaatsen rond de server waar vanaf fase 2 je echte websites komen.
const placeholderNodes: OrbitNode[] = [
  { id: 'w1', angle: -30, ring: 1, label: 'Website', tone: 'muted' },
  { id: 'w2', angle: 90, ring: 1, label: 'Website', tone: 'muted' },
  { id: 'w3', angle: 210, ring: 1, label: 'Website', tone: 'muted' },
  { id: 'c1', angle: 30, ring: 2, tone: 'muted' },
  { id: 'c2', angle: 150, ring: 2, tone: 'muted' },
  { id: 'c3', angle: 270, ring: 2, tone: 'muted' },
];

const phases = [
  { n: 0, title: 'Fundament', text: 'Login met 2FA, ontwerp, menu, PWA' },
  { n: 1, title: 'Live server', text: 'Overzicht, widgets, grafieken' },
  { n: 2, title: 'Hosting', text: 'Websites, containers, domeinen' },
  { n: 3, title: 'Beheer', text: 'Bestanden en terminal' },
  { n: 4, title: 'Persoonlijke hub', text: 'Agenda, taken, notities, uitgaven' },
  { n: 5, title: 'Netwerk', text: 'Netwerk, apparaten, firewall, energie' },
  { n: 6, title: 'Uitbreidingen', text: 'Databases, apps, printer, delen' },
  { n: 7, title: 'Afwerking', text: 'Meldingen, synchronisatie, live zetten' },
];
const CURRENT_PHASE = 0;

const quickLinks = ['server', 'websites', 'agenda', 'tasks', 'notes', 'settings'];

export function DashboardPage() {
  const user = useUser();
  const firstName = user.displayName.split(' ')[0];

  return (
    <>
      <PageHeader
        eyebrow={longDate()}
        title={
          <>
            {greeting()}, <span className="text-gradient">{firstName}</span>
          </>
        }
        description="Hier komt je dagelijkse cockpit: je server live in het midden, met je sites, taken en afspraken eromheen."
      />

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card className="relative overflow-hidden">
          <CardHeader
            icon={<Server />}
            title="Je server"
            description="Processor, geheugen, temperatuur en opslag, live."
            action={<Badge tone="warning" dot>Nog geen live data</Badge>}
          />
          <CardBody>
            <div className="mx-auto max-w-[460px] py-2">
              <OrbitScene
                nodes={placeholderNodes}
                center={
                  <div className="px-3 text-center">
                    <Server className="mx-auto size-7 text-accent" />
                    <p className="mt-2 text-[13px] font-semibold text-fg">Server</p>
                    <p className="text-[11px] text-subtle">live vanaf fase 1</p>
                  </div>
                }
              />
            </div>
            <p className="mt-2 text-center text-[12.5px] text-subtle">
              Er worden hier bewust geen verzonnen cijfers getoond. De meters koppelen in fase 1 aan je echte server.
            </p>
          </CardBody>
        </Card>

        <div className="grid content-start gap-3">
          <Card>
            <CardHeader title="Bouwplan" description={`Fase ${CURRENT_PHASE} is klaar, fase ${CURRENT_PHASE + 1} is de volgende.`} />
            <CardBody className="pt-3">
              <ol className="relative space-y-0.5">
                {phases.map((p, i) => {
                  const done = p.n <= CURRENT_PHASE;
                  const next = p.n === CURRENT_PHASE + 1;
                  return (
                    <motion.li
                      key={p.n}
                      initial={{ opacity: 0, x: -6 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ delay: 0.05 + i * 0.035 }}
                      className={cn('flex items-center gap-3 rounded-xl px-2 py-2', next && 'bg-accent-soft')}
                    >
                      <span
                        className={cn(
                          'grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular',
                          done ? 'bg-success text-white' : next ? 'bg-accent text-white' : 'bg-sunken text-subtle',
                        )}
                      >
                        {done ? <Check className="size-3.5" strokeWidth={3} /> : p.n}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className={cn('text-[13.5px] font-medium', done || next ? 'text-fg' : 'text-muted')}>{p.title}</p>
                        <p className="truncate text-[12px] text-subtle">{p.text}</p>
                      </div>
                      {next && <Badge tone="accent">volgende</Badge>}
                    </motion.li>
                  );
                })}
              </ol>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Snel naar" description={<>Tip: druk <Kbd>g</Kbd> en dan een letter, of <Kbd>?</Kbd> voor alles.</>} />
            <CardBody className="grid grid-cols-2 gap-2 pt-3 sm:grid-cols-3">
              {quickLinks.map((id) => {
                const item = navItems.find((n) => n.id === id)!;
                const Icon = item.icon;
                return (
                  <Link
                    key={id}
                    to={item.path}
                    className="group relative flex flex-col gap-3 rounded-2xl border border-line bg-sunken p-3 transition-[transform,border-color,background-color] duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:bg-surface-2"
                  >
                    <Icon className="size-[18px] text-accent" />
                    <span className="text-[13px] font-medium text-fg">{item.label}</span>
                    <ArrowUpRight className="absolute top-3 right-3 size-3.5 text-subtle opacity-0 transition-opacity group-hover:opacity-100" />
                  </Link>
                );
              })}
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}

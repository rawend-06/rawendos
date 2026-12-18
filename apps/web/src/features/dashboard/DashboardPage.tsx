import { Link } from '@tanstack/react-router';
import { motion } from 'motion/react';
import { ArrowRight, ArrowUpRight, Bell, Check, Map as MapIcon, SlidersHorizontal, Zap } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useNav } from '@/app/nav';
import { Deck } from '@/components/layout/Deck';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge, Kbd } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Tile } from '@/components/ui/Tile';
import { useUser } from '@/features/auth/queries';
import { NotificationList } from '@/features/notifications/NotificationList';
import { useNotifications } from '@/features/notifications/queries';
import { ContainersWidget, WebsitesWidget } from '@/features/hosting/widgets';
import { CoresWidget, DisksWidget, NetworkWidget, ServerWidget, SystemWidget } from '@/features/server/widgets';
import { DevicesWidget, EnergyWidget, InternetWidget, SecurityWidget, SpeedWidget } from '@/features/network/widgets';
import { CountdownsWidget, QuickNoteWidget, TasksWidget, TodayWidget } from '@/features/personal/widgets';
import { PrinterWidget } from '@/features/printer/widgets';
import { cn } from '@/lib/cn';
import { greeting, longDate } from '@/lib/format';
import { CustomizeDialog } from './CustomizeDialog';
import { useWidgetLayout, type WidgetDef } from './use-layout';

interface Widget extends WidgetDef {
  admin?: boolean;
  render: () => ReactNode;
}

const widgets: Widget[] = [
  { id: 'server', admin: true, title: 'Je server', description: 'Live kern met processor, geheugen, temperatuur en opslag', defaultSize: 'wide', render: () => <ServerWidget /> },
  { id: 'websites', admin: true, title: 'Websites', description: 'Je sites en of ze online zijn', defaultSize: 'normal', render: () => <WebsitesWidget /> },
  { id: 'containers', admin: true, title: 'Containers', description: 'Wat er in Docker draait', defaultSize: 'normal', defaultVisible: false, render: () => <ContainersWidget /> },
  { id: 'today', title: 'Vandaag', description: 'Je afspraken van vandaag en wanneer je moet vertrekken', defaultSize: 'normal', render: () => <TodayWidget /> },
  { id: 'tasks', title: 'Taken', description: 'Taken voor vandaag toevoegen en afvinken', defaultSize: 'normal', render: () => <TasksWidget /> },
  { id: 'countdowns', title: 'Aftellen', description: 'Hoe lang nog tot…', defaultSize: 'normal', render: () => <CountdownsWidget /> },
  { id: 'quicknote', title: 'Snelle notitie', description: 'Iets opschrijven zonder naar Notities te gaan', defaultSize: 'normal', render: () => <QuickNoteWidget /> },
  { id: 'quick', title: 'Snel doen', description: 'Acties en snelkoppelingen', defaultSize: 'normal', render: () => <QuickWidget /> },
  { id: 'notifications', title: 'Meldingen', description: 'Je laatste meldingen', defaultSize: 'normal', render: () => <NotificationsWidget /> },
  { id: 'network', admin: true, title: 'Netwerk live', description: 'Verkeer binnen en buiten', defaultSize: 'normal', render: () => <NetworkWidget /> },
  { id: 'internet', admin: true, title: 'Internet', description: 'Verbinding, ping en verkeer van vandaag', defaultSize: 'normal', defaultVisible: false, render: () => <InternetWidget /> },
  { id: 'speedtest', admin: true, title: 'Snelheidstest', description: 'Je internetsnelheid testen', defaultSize: 'normal', defaultVisible: false, render: () => <SpeedWidget /> },
  { id: 'devices', admin: true, title: 'Apparaten', description: 'Wie er online is, en computers aanzetten', defaultSize: 'normal', defaultVisible: false, render: () => <DevicesWidget /> },
  { id: 'security', admin: true, title: 'Beveiliging', description: 'Firewall en wat er tegengehouden werd', defaultSize: 'normal', defaultVisible: false, render: () => <SecurityWidget /> },
  { id: 'energy', admin: true, title: 'Energie', description: 'Verbruik en kostprijs', defaultSize: 'normal', defaultVisible: false, render: () => <EnergyWidget /> },
  { id: 'printer', title: 'Printer', description: 'Toner, papier en wat er nog afgedrukt wordt', defaultSize: 'normal', defaultVisible: false, render: () => <PrinterWidget /> },
  { id: 'disks', admin: true, title: 'Opslag', description: 'Ruimte op je schijven', defaultSize: 'normal', defaultVisible: false, render: () => <DisksWidget /> },
  { id: 'system', admin: true, title: 'Systeem', description: 'Wat er in je server zit', defaultSize: 'normal', defaultVisible: false, render: () => <SystemWidget /> },
  { id: 'cores', admin: true, title: 'Per kern', description: 'Elke processorkern apart', defaultSize: 'normal', defaultVisible: false, render: () => <CoresWidget /> },
  { id: 'plan', title: 'Bouwplan', description: 'Wat er klaar is en wat er komt', defaultSize: 'normal', defaultVisible: false, render: () => <PlanWidget /> },
];

export function DashboardPage() {
  const user = useUser();
  const firstName = user.displayName.split(' ')[0];
  const available = useMemo(() => widgets.filter((w) => !w.admin || user.role === 'admin'), [user.role]);
  const layout = useWidgetLayout('dashboard', available);
  const [customizing, setCustomizing] = useState(false);
  const visible = layout.items.filter((i) => i.visible);

  // Alles moet op één scherm passen: op de laptop maximaal 6 vakken (een brede widget telt voor 2).
  const shown: typeof visible = [];
  let cells = 0;
  for (const item of visible) {
    const need = item.size === 'wide' ? 2 : 1;
    if (cells + need > CAPACITY) continue;
    shown.push(item);
    cells += need;
  }
  const hidden = visible.length - shown.length;

  return (
    <>
      <PageHeader
        eyebrow={longDate()}
        title={
          <>
            {greeting()}, <span className="text-gradient">{firstName}</span>
          </>
        }
        actions={
          <>
            {hidden > 0 && <Badge>{hidden} past niet op het scherm</Badge>}
            <Button size="sm" icon={<SlidersHorizontal className="size-4" />} onClick={() => setCustomizing(true)}>
              Aanpassen
            </Button>
          </>
        }
      />

      {layout.ready &&
        (shown.length === 0 ? (
          <Card className="flex-1 items-center justify-center">
            <p className="text-[13.5px] text-muted">
              Alle widgets staan uit.{' '}
              <button className="font-medium text-accent" onClick={() => setCustomizing(true)}>
                Kies er een paar
              </button>
              .
            </p>
          </Card>
        ) : (
          <Deck className={cn('grid-flow-row-dense grid-cols-3', cells > 3 ? 'grid-rows-2' : 'grid-rows-1')} labels={shown.map((i) => available.find((x) => x.id === i.id)!.title)}>
            {shown.map((item, i) => {
              const w = available.find((x) => x.id === item.id)!;
              return (
                <motion.div
                  key={item.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.04, duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}
                  className={cn('flex min-h-0 min-w-0 flex-col [&>*]:flex-1', item.size === 'wide' && 'lg:col-span-2')}
                >
                  {w.render()}
                </motion.div>
              );
            })}
          </Deck>
        ))}

      <CustomizeDialog
        open={customizing}
        onOpenChange={setCustomizing}
        items={layout.items}
        defs={available}
        onChange={layout.setItems}
        onReset={layout.reset}
      />
    </>
  );
}

// ---------------------------------------------------------------- algemene widgets

function QuickWidget() {
  const { role } = useUser();
  const { items } = useNav();
  const ids = role === 'admin' ? ['server', 'websites', 'agenda', 'tasks', 'notes', 'settings'] : ['agenda', 'tasks', 'notes', 'tomorrow', 'share', 'settings'];
  return (
    <Card className="h-full">
      <CardHeader icon={<Zap />} title="Snel doen" description={<>Tip: <Kbd>g</Kbd> + letter, of <Kbd>?</Kbd></>} />
      <CardBody className="flex flex-col gap-2">
        <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-3 gap-2">
          {ids.map((id) => {
            const item = items.find((n) => n.id === id);
            if (!item) return null;
            const Icon = item.icon;
            return (
              <Link
                key={id}
                to={item.path}
                className="group relative flex min-h-0 flex-col items-center justify-center gap-1.5 glass-tile rounded-2xl p-2 text-center transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_22px_-14px_var(--accent)]"
              >
                <Tile size={32} soft>
                  <Icon />
                </Tile>
                <span className="max-w-full truncate text-[12px] font-medium text-fg">{item.label}</span>
                <ArrowUpRight className="absolute top-2.5 right-2.5 size-3.5 text-subtle opacity-0 transition-opacity group-hover:opacity-100" />
              </Link>
            );
          })}
        </div>
      </CardBody>
    </Card>
  );
}

function NotificationsWidget() {
  const { data } = useNotifications();
  return (
    <Card className="h-full">
      <CardHeader
        icon={<Bell />}
        title="Meldingen"
        description={data?.unread ? `${data.unread} ongelezen` : 'Alles gelezen'}
        action={
          <Link to="/meldingen" className="flex h-8 items-center gap-1 rounded-full bg-accent-soft px-3 text-[12.5px] font-medium text-accent hover:bg-accent hover:text-white">
            Alle <ArrowRight className="size-3.5" />
          </Link>
        }
      />
      <CardBody>
        <NotificationList items={(data?.items ?? []).slice(0, 4)} compact />
      </CardBody>
    </Card>
  );
}

const phases = [
  { n: 0, title: 'Fundament', text: 'Login met 2FA, ontwerp, menu, PWA' },
  { n: 1, title: 'Live server', text: 'Overzicht, widgets, grafieken, rollen' },
  { n: 2, title: 'Hosting', text: 'Websites, containers, domeinen' },
  { n: 3, title: 'Beheer', text: 'Bestanden en terminal' },
  { n: 4, title: 'Persoonlijke hub', text: 'Agenda, taken, notities, uitgaven' },
  { n: 5, title: 'Netwerk', text: 'Netwerk, apparaten, firewall, energie' },
  { n: 6, title: 'Uitbreidingen', text: 'Databases, apps, printer, delen' },
  { n: 7, title: 'Afwerking', text: 'Meldingen, synchronisatie, live zetten' },
];
const CURRENT_PHASE = 6;
const CAPACITY = 6;

function PlanWidget() {
  return (
    <Card className="h-full">
      <CardHeader icon={<MapIcon />} title="Bouwplan" description={`Fase ${CURRENT_PHASE} klaar, fase ${CURRENT_PHASE + 1} is de volgende`} />
      <CardBody className="pt-2">
        <ol className="space-y-px">
          {phases.map((p) => {
            const done = p.n <= CURRENT_PHASE;
            const next = p.n === CURRENT_PHASE + 1;
            return (
              <li key={p.n} className={cn('flex items-center gap-2.5 rounded-xl px-2 py-1', next && 'bg-accent-soft')}>
                <span
                  className={cn(
                    'grid size-5 shrink-0 place-items-center rounded-full text-[10.5px] font-semibold tabular',
                    done ? 'bg-success text-white' : next ? 'bg-accent text-white' : 'bg-sunken text-subtle',
                  )}
                >
                  {done ? <Check className="size-3" strokeWidth={3} /> : p.n}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={cn('truncate text-[12.5px] font-medium', done || next ? 'text-fg' : 'text-muted')}>
                    {p.title} <span className="font-normal text-subtle">· {p.text}</span>
                  </p>
                </div>
                {next && <Badge tone="accent">volgende</Badge>}
              </li>
            );
          })}
        </ol>
      </CardBody>
    </Card>
  );
}

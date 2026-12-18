import { Gauge, MonitorSmartphone, Power, Router, ShieldCheck, ShieldOff, Zap } from 'lucide-react';
import { deviceTitle } from '@rawendos/shared';
import { BarMeter } from '@/components/charts/Meter';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { cost, kwh, watt } from '@/features/energy/tips';
import { bytes, percent, relativeTime } from '@/lib/format';
import { InfoRow, LoadError, mbit, MoreLink, ms, Skeleton, Stat } from './parts';
import { useBlocked, useDevices, useEnergy, useFirewall, useNetwork, useSpeedTest, useWake } from './queries';

export function InternetWidget() {
  const { data, error } = useNetwork();
  return (
    <Card className="h-full">
      <CardHeader
        icon={<Router />}
        title="Internet"
        description={!data ? 'Je verbinding' : data.online === null ? 'Nog niet gemeten' : data.online ? 'Werkt' : 'Geen verbinding'}
        action={<MoreLink to="/netwerk">Netwerk</MoreLink>}
      />
      <CardBody>
        {!data ? (
          error ? <LoadError error={error} /> : <Skeleton />
        ) : (
          <>
            <div className="mb-2 grid grid-cols-2 gap-2">
              <Stat label="Ping" value={ms(data.ping?.internet)} hint={data.lossHour === null ? undefined : `${percent(data.lossHour, 1)} verlies`} />
              <Stat label="Vandaag" value={bytes(data.today.rx + data.today.tx)} hint={`maand ${bytes(data.month.rx + data.month.tx)}`} />
            </div>
            <InfoRow label="Publiek adres" value={data.info.publicIp} copy />
            <InfoRow label="Server" value={data.info.localIp} copy />
          </>
        )}
      </CardBody>
    </Card>
  );
}

export function SpeedWidget() {
  const speed = useSpeedTest();
  const network = useNetwork();
  const last = speed.data?.tests[0];
  const paid = network.data?.settings.down;
  const pct = last && paid ? (last.down / paid) * 100 : null;
  return (
    <Card className="h-full">
      <CardHeader
        icon={<Gauge />}
        tone="cyan"
        title="Snelheidstest"
        description={speed.running ? 'Bezig, zo’n 20 seconden…' : last ? `Getest ${relativeTime(last.t)}` : 'Nog niet getest'}
        action={
          <Button size="sm" variant="primary" loading={speed.running} onClick={speed.start}>
            Testen
          </Button>
        }
      />
      <CardBody className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Downloaden" value={last ? mbit(last.down) : '–'} />
          <Stat label="Uploaden" value={last ? mbit(last.up) : '–'} />
        </div>
        {speed.data?.error && !speed.running ? (
          <p className="text-[12.5px] text-danger">{speed.data.error}</p>
        ) : pct !== null ? (
          <div>
            <p className="mb-1.5 text-[12.5px] text-muted">{percent(pct)} van je abonnement ({mbit(paid!)})</p>
            <BarMeter value={pct} tone="cyan" level={pct >= 80 ? 'ok' : 'warning'} />
          </div>
        ) : (
          <p className="text-[12.5px] text-muted">Ping: {ms(last?.ping)}</p>
        )}
      </CardBody>
    </Card>
  );
}

/** Toestellen die je kan aanzetten staan bovenaan, met de knop erbij. */
export function DevicesWidget() {
  const { data, error } = useDevices();
  const wake = useWake();
  const devices = data?.devices ?? [];
  const online = devices.filter((d) => d.online).length;
  const fresh = devices.filter((d) => d.isNew).length;
  const list = [...devices].sort((a, b) => Number(b.wol) - Number(a.wol) || Number(b.isNew) - Number(a.isNew) || Number(b.online) - Number(a.online)).slice(0, 5);
  return (
    <Card className="h-full">
      <CardHeader
        icon={<MonitorSmartphone />}
        tone="green"
        title="Apparaten"
        description={data ? `${online} online${fresh ? `, ${fresh} nieuw` : ''}` : 'Toestellen in je netwerk'}
        action={<MoreLink to="/apparaten">Alle</MoreLink>}
      />
      <CardBody className="space-y-1">
        {!data && (error ? <LoadError error={error} /> : <Skeleton />)}
        {data && !list.length && <p className="py-4 text-center text-[13px] text-muted">Je netwerk wordt straks gescand.</p>}
        {list.map((d) => (
          <div key={d.mac} className="flex h-9 items-center gap-2.5 px-1 text-[13.5px]">
            <span className={d.online ? 'size-2 shrink-0 rounded-full bg-success' : 'size-2 shrink-0 rounded-full bg-line-strong'} />
            <span className="min-w-0 flex-1 truncate font-medium">{deviceTitle(d)}</span>
            {d.isNew && <Badge tone="accent">Nieuw</Badge>}
            {d.wol && !d.online ? (
              <Button size="sm" variant="secondary" aria-label={`${deviceTitle(d)} aanzetten`} loading={wake.isPending && wake.variables?.mac === d.mac} icon={<Power className="size-3.5" />} onClick={() => wake.mutate({ mac: d.mac, name: deviceTitle(d) })}>
                Aanzetten
              </Button>
            ) : (
              <span className="shrink-0 text-[12px] text-subtle">{d.online ? 'online' : 'uit'}</span>
            )}
          </div>
        ))}
      </CardBody>
    </Card>
  );
}

export function SecurityWidget() {
  const { data, error } = useFirewall();
  const blocked = useBlocked();
  const top = blocked.data?.topPorts[0];
  return (
    <Card className="h-full">
      <CardHeader
        icon={data && !data.enabled ? <ShieldOff /> : <ShieldCheck />}
        tone={data && !data.enabled ? 'rose' : 'green'}
        title="Beveiliging"
        description={!data ? 'Je firewall' : !data.available ? 'Firewall niet beschikbaar' : data.enabled ? 'Firewall staat aan' : 'Firewall staat uit'}
        action={<MoreLink to="/firewall">Firewall</MoreLink>}
      />
      <CardBody>
        {!data ? (
          error ? <LoadError error={error} /> : <Skeleton />
        ) : !data.available ? (
          <p className="text-[13px] text-muted">{data.reason}</p>
        ) : (
          <>
            <div className="mb-2 grid grid-cols-2 gap-2">
              <Stat label="Tegengehouden" value={blocked.data?.total ?? '–'} hint="laatste 24 uur" />
              <Stat label="Regels" value={data.rules.length} hint={data.defaultIn === 'allow' ? 'rest mag door' : 'rest is dicht'} />
            </div>
            {top && <InfoRow label="Meest geprobeerd" value={`poort ${top.port} (${top.count}×)`} />}
            {blocked.data?.recent[0]?.t && <InfoRow label="Laatste poging" value={relativeTime(blocked.data.recent[0].t)} />}
          </>
        )}
      </CardBody>
    </Card>
  );
}

export function EnergyWidget() {
  const day = useEnergy('day');
  const month = useEnergy('month');
  const top = month.data?.meters.filter((m) => m.kwh > 0).slice(0, 3) ?? [];
  return (
    <Card className="h-full">
      <CardHeader icon={<Zap />} tone="amber" title="Energie" description={day.data ? `Nu ${watt(day.data.nowWatts)}` : 'Verbruik en kostprijs'} action={<MoreLink to="/energie">Energie</MoreLink>} />
      <CardBody>
        {!day.data || !month.data ? (
          day.error ? <LoadError error={day.error} /> : <Skeleton />
        ) : (
          <>
            <div className="mb-2 grid grid-cols-2 gap-2">
              <Stat label="Vandaag" value={cost(day.data.total, day.data.price)} hint={kwh(day.data.total)} />
              <Stat label="Deze maand" value={cost(month.data.total, month.data.price)} hint={kwh(month.data.total)} />
            </div>
            {top.map((m) => (
              <InfoRow key={m.id} label={m.name} value={cost(m.kwh, month.data!.price)} />
            ))}
          </>
        )}
      </CardBody>
    </Card>
  );
}

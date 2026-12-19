import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  createDeviceSchema,
  DATE_RE,
  energyPeriods,
  energySettingsSchema,
  firewallRuleInputSchema,
  lockoutRisk,
  macSchema,
  meterInputSchema,
  networkSettingsSchema,
  updateDeviceSchema,
  type WatchedDomain,
} from '@rawendos/shared';
import type { ConfirmStore } from '../auth/confirm';
import { checkDomain } from '../hosting/monitor';
import type { SiteStore } from '../hosting/store';
import { conflict, HttpError, notFound, parse } from '../lib/http';
import type { NetworkService } from './service';

const macParams = z.object({ mac: macSchema });
const idParams = z.object({ id: z.coerce.number().int().positive() });
const force = z.object({ force: z.enum(['0', '1']).default('0') });
const pingRanges = { '1h': [3600_000, 60_000], '24h': [86_400_000, 600_000], '7d': [7 * 86_400_000, 3600_000] } as const;

/** Netwerk, toestellen, firewall en energie. Alles alleen voor de beheerder (zie ADMIN_PREFIXES). */
export function networkRoutes(app: FastifyInstance, deps: { service: NetworkService; confirm: ConfirmStore; sites: SiteStore; publicUrl: string }) {
  const { service, confirm, sites, publicUrl } = deps;
  const { store } = service;

  // ---------------------------------------------------------------- netwerk

  app.get('/api/network', () => service.overview());
  app.put('/api/network/settings', (req) => {
    const settings = parse(networkSettingsSchema, req.body);
    store.saveSetting('network', { ...settings, domains: [...new Set(settings.domains)] });
    return service.settings();
  });

  app.get('/api/network/ping', (req) => {
    const { range } = parse(z.object({ range: z.enum(['1h', '24h', '7d']).default('1h') }), req.query);
    const [span, bucket] = pingRanges[range];
    return store.pings(Date.now() - span, bucket);
  });

  app.get('/api/network/speedtest', () => service.speedState());
  app.post('/api/network/speedtest', () => service.startSpeedTest());

  app.get('/api/network/listeners', () => service.agent.listeners());

  // Het adres van RawendOS zelf komt uit de instellingen op de server, niet uit de code.
  const panel = publicUrl.startsWith('https://') ? [{ domain: new URL(publicUrl).hostname, site: 'RawendOS' }] : [];
  const watched = (): WatchedDomain[] => {
    const own = [...panel, ...sites.list().filter((s) => s.domain).map((s) => ({ domain: s.domain!, site: s.name }))];
    const extra = service.settings().domains.filter((d) => !own.some((o) => o.domain === d));
    return [...own, ...extra.map((domain) => ({ domain, site: null }))];
  };
  app.get('/api/network/domains', () => watched());
  app.get('/api/network/domains/check', (req) => {
    const { domain } = parse(z.object({ domain: z.string() }), req.query);
    // Alleen domeinen uit de lijst, zodat dit geen algemene "haal dit adres op"-knop is.
    if (!watched().some((w) => w.domain === domain)) throw notFound('Dit domein staat niet in je lijst.');
    return checkDomain(domain);
  });

  // ---------------------------------------------------------------- toestellen

  app.get('/api/devices', () => service.deviceList());
  app.post('/api/devices/scan', async () => {
    await service.scan();
    return service.deviceList();
  });
  app.post('/api/devices/seen', () => {
    store.seenAll();
    return service.deviceList();
  });
  app.post('/api/devices', (req) => {
    const input = parse(createDeviceSchema, req.body);
    store.createDevice(input, Date.now());
    return store.device(input.mac, service.lastScan);
  });
  app.patch('/api/devices/:mac', (req) => {
    const { mac } = parse(macParams, req.params);
    store.updateDevice(mac, parse(updateDeviceSchema, req.body));
    return store.device(mac, service.lastScan);
  });
  app.delete('/api/devices/:mac', (req) => {
    store.removeDevice(parse(macParams, req.params).mac);
    return { ok: true };
  });
  app.post('/api/devices/:mac/wake', async (req) => {
    await service.wake(parse(macParams, req.params).mac);
    return { ok: true };
  });

  // ---------------------------------------------------------------- firewall

  app.get('/api/firewall', () => service.agent.firewall());
  app.get('/api/firewall/blocked', () => service.agent.blocked());

  /** Waarschuwt als je jezelf of je websites zou buitensluiten; met force=1 mag het toch. */
  const guard = async (query: unknown, change: Parameters<typeof lockoutRisk>[1]) => {
    if (parse(force, query).force === '1') return;
    const risk = lockoutRisk(await service.agent.firewall(), change);
    if (risk) throw new HttpError(409, 'lockout', risk);
  };

  app.put('/api/firewall', async (req) => {
    confirm.require(req);
    return service.agent.setFirewall(parse(z.object({ enabled: z.boolean() }), req.body).enabled);
  });
  app.post('/api/firewall/rules', async (req) => {
    confirm.require(req);
    const rule = parse(firewallRuleInputSchema, req.body);
    await guard(req.query, { add: rule });
    return service.agent.addFirewallRule(rule);
  });
  app.delete('/api/firewall/rules', async (req) => {
    confirm.require(req);
    const { id } = parse(z.object({ id: z.string().min(1).max(400) }), req.query);
    await guard(req.query, { remove: id });
    return service.agent.removeFirewallRule(id);
  });

  // ---------------------------------------------------------------- energie

  app.get('/api/energy', (req) => {
    const { period, date } = parse(z.object({ period: z.enum(energyPeriods).default('week'), date: z.string().regex(DATE_RE).optional() }), req.query);
    return service.energy(period, date);
  });
  app.put('/api/energy/settings', (req) => {
    const settings = parse(energySettingsSchema, req.body);
    store.saveSetting('energy', settings);
    return settings;
  });
  app.post('/api/energy/meters/test', async (req) => ({ watts: await service.testMeter(parse(meterInputSchema, req.body)).catch((e: unknown) => {
    throw e instanceof HttpError ? e : conflict((e as Error).message);
  }) }));
  app.post('/api/energy/meters', (req) => {
    const id = store.saveMeter(null, parse(meterInputSchema, req.body));
    service.meterChanged(id);
    return { id };
  });
  app.put('/api/energy/meters/:id', (req) => {
    const id = store.saveMeter(parse(idParams, req.params).id, parse(meterInputSchema, req.body));
    service.meterChanged(id);
    return { id };
  });
  app.delete('/api/energy/meters/:id', (req) => {
    store.removeMeter(parse(idParams, req.params).id);
    return { ok: true };
  });
}

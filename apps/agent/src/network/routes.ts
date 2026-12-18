import { firewallRuleInputSchema, localHostSchema, macSchema } from '@rawendos/shared';
import { HostingError } from '../hosting/files';
import type { Handler, Route } from '../hosting/routes';
import type { NetworkProvider } from './provider';

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: { issues: { message: string }[] } };
}

/** De agent controleert alles zelf opnieuw: deze waarden gaan naar ufw en het netwerk. */
function check<T>(schema: Schema<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HostingError(r.error.issues[0]?.message ?? 'Ongeldige invoer.', 400, 'bad_request');
  return r.data;
}

export function networkRoutes(net: NetworkProvider): Route[] {
  const r = (method: string, path: string, handler: Handler): Route => ({ method, pattern: new RegExp(`^${path}$`), handler });
  return [
    r('GET', '/v1/network/info', () => net.info()),
    r('GET', '/v1/network/ping', () => net.ping()),
    r('GET', '/v1/network/listeners', () => net.listeners()),
    r('POST', '/v1/network/speedtest', () => net.speedtest()),
    r('POST', '/v1/network/scan', () => net.scan()),
    r('POST', '/v1/network/wake', async (req) => {
      await net.wake(check(macSchema, (await req.json<{ mac?: unknown }>()).mac));
      return { ok: true };
    }),
    r('GET', '/v1/firewall', () => net.firewall()),
    r('GET', '/v1/firewall/blocked', () => net.blocked()),
    r('PUT', '/v1/firewall', async (req) => {
      const { enabled } = await req.json<{ enabled?: unknown }>();
      if (typeof enabled !== 'boolean') throw new HostingError('Aan of uit?', 400, 'bad_request');
      return net.setFirewall(enabled);
    }),
    r('POST', '/v1/firewall/rules', async (req) => net.addRule(check(firewallRuleInputSchema, await req.json()))),
    r('DELETE', '/v1/firewall/rules', ({ url }) => {
      const id = url.searchParams.get('id');
      if (!id) throw new HostingError('Regel ontbreekt.', 400, 'bad_request');
      return net.removeRule(id);
    }),
    r('GET', '/v1/energy/meter', async ({ url }) => {
      const kind = url.searchParams.get('kind');
      if (kind !== 'shelly' && kind !== 'tasmota') throw new HostingError('Onbekende meter.', 400, 'bad_request');
      return { watts: await net.readMeter(kind, check(localHostSchema, url.searchParams.get('host'))) };
    }),
  ];
}

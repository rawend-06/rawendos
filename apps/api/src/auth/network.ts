import { BlockList, isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';

/**
 * Adressen van het thuisnetwerk en Tailscale. Het eerste account aanmaken mag
 * alleen van hieruit, zodat niemand via internet je paneel kan "claimen".
 */
const trusted = new BlockList();
trusted.addSubnet('127.0.0.0', 8, 'ipv4');
trusted.addSubnet('10.0.0.0', 8, 'ipv4');
trusted.addSubnet('172.16.0.0', 12, 'ipv4');
trusted.addSubnet('192.168.0.0', 16, 'ipv4');
trusted.addSubnet('100.64.0.0', 10, 'ipv4'); // Tailscale
trusted.addAddress('::1', 'ipv6');
trusted.addSubnet('fc00::', 7, 'ipv6'); // privé IPv6 (ook Tailscale)
trusted.addSubnet('fe80::', 10, 'ipv6');

export function isTrustedNetwork(ip: string): boolean {
  const plain = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  const family = isIP(plain);
  if (family === 0) return false;
  return trusted.check(plain, family === 4 ? 'ipv4' : 'ipv6');
}

/**
 * Komt dit verzoek van thuis? Zit er een proxy (Caddy) voor die we niet vertrouwen, dan zien we
 * alleen het adres van die proxy en lijkt iedereen van thuis te komen. Dan zeggen we dus nee.
 */
export function isHomeRequest(req: FastifyRequest): boolean {
  const viaUnknownProxy = req.headers['x-forwarded-for'] !== undefined && (req.ips?.length ?? 1) < 2;
  return !viaUnknownProxy && isTrustedNetwork(req.ip);
}

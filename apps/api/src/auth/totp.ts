import { Secret, TOTP } from 'otpauth';
import QRCode from 'qrcode';

const PERIOD = 30;

function totpFor(secret: string, label: string) {
  return new TOTP({
    issuer: 'RawendOS',
    label,
    algorithm: 'SHA1',
    digits: 6,
    period: PERIOD,
    secret: Secret.fromBase32(secret),
  });
}

export const createTotpSecret = () => new Secret({ size: 20 }).base32;

export async function totpSetupInfo(secret: string, label: string) {
  const otpauthUrl = totpFor(secret, label).toString();
  const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 240, errorCorrectionLevel: 'M' });
  return { secret, otpauthUrl, qrDataUrl };
}

/** Laatst gebruikte tijdstap per gebruiker, zodat een code geen tweede keer werkt. */
const lastUsedStep = new Map<number, number>();

export function verifyTotp(userId: number, secret: string, token: string, now = Date.now()): boolean {
  const delta = totpFor(secret, 'check').validate({ token, timestamp: now, window: 1 });
  if (delta === null) return false;
  const step = Math.floor(now / 1000 / PERIOD) + delta;
  if ((lastUsedStep.get(userId) ?? -1) >= step) return false;
  lastUsedStep.set(userId, step);
  return true;
}

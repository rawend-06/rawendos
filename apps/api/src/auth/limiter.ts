/**
 * Blokkeert een IP-adres na te veel foute pogingen (wachtwoord of 2FA-code).
 * Bewust in het geheugen: na een herstart begint de teller opnieuw.
 */
export class LoginLimiter {
  private readonly entries = new Map<string, { failures: number; lockedUntil: number; lastFailure: number }>();

  constructor(
    private readonly maxFailures = 5,
    private readonly lockMs = 15 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Aantal seconden dat dit adres nog geblokkeerd is (0 = niet geblokkeerd). */
  lockedFor(key: string): number {
    const entry = this.entries.get(key);
    if (!entry) return 0;
    const remaining = entry.lockedUntil - this.now();
    return remaining > 0 ? Math.ceil(remaining / 1000) : 0;
  }

  fail(key: string): void {
    const now = this.now();
    const entry = this.entries.get(key) ?? { failures: 0, lockedUntil: 0, lastFailure: 0 };
    // Oude fouten (langer dan de blokkeerduur geleden) tellen niet meer mee.
    if (now - entry.lastFailure > this.lockMs) entry.failures = 0;
    entry.failures += 1;
    entry.lastFailure = now;
    if (entry.failures >= this.maxFailures) {
      entry.lockedUntil = now + this.lockMs;
      entry.failures = 0;
    }
    this.entries.set(key, entry);
  }

  succeed(key: string): void {
    this.entries.delete(key);
  }
}

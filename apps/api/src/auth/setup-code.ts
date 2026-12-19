import fs from 'node:fs';
import path from 'node:path';
import { safeEqual, sha256 } from './crypto';

const clean = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * install.sh zet een code klaar in <data>/setup-code. Zolang die er staat, kan alleen wie de code
 * kent het eerste account (de eigenaar) maken. Daarna verdwijnt het bestand.
 */
export class SetupCode {
  private readonly file: string | null;

  constructor(dataDir: string) {
    this.file = dataDir === ':memory:' ? null : path.join(dataDir, 'setup-code');
  }

  private read() {
    if (!this.file || !fs.existsSync(this.file)) return null;
    return clean(fs.readFileSync(this.file, 'utf8'));
  }

  required() {
    return this.read() !== null;
  }

  matches(given: string | undefined) {
    const code = this.read();
    // Een leeg bestand is een fout bij het installeren; dan laten we niemand binnen.
    return code === null || (code.length >= 8 && safeEqual(sha256(code), sha256(clean(given ?? ''))));
  }

  clear() {
    if (this.file) fs.rmSync(this.file, { force: true });
  }
}

import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { PanelInfo } from '@rawendos/shared';
import { HostingError } from '../hosting/files';

const run = promisify(execFile);
const SYSTEMCTL = '/usr/bin/systemctl';
const UNIT = 'rawendos-update.service';

/**
 * RawendOS zelf bijwerken. Het echte werk doet deploy/update.sh in een eigen systeemdienst, want
 * deze agent wordt daarbij zelf herstart.
 */
export class Panel {
  /** `appDir` is de installatiemap van deploy/install.sh; leeg = niet zo geïnstalleerd. */
  constructor(private readonly appDir: string | null) {}

  private async git(args: string[], timeout = 10_000) {
    const { stdout } = await run('git', ['-C', join(this.appDir!, 'repo'), ...args], { timeout, env: { ...process.env, LANG: 'C', GIT_TERMINAL_PROMPT: '0' } });
    return stdout.trim();
  }

  async info(): Promise<PanelInfo> {
    const none: PanelInfo = { installed: false, version: null, builtAt: null, changes: [], updating: false, message: null };
    if (!this.appDir) return none;
    const commit = (await readFile(join(this.appDir, 'current', 'COMMIT'), 'utf8').catch(() => '')).trim();
    if (!/^[0-9a-f]{40}$/.test(commit)) return none;
    let message: string | null = null;
    await this.git(['fetch', '--quiet', 'origin', 'main'], 30_000).catch(() => {
      message = 'GitHub is nu niet bereikbaar; je ziet misschien niet de nieuwste versie.';
    });
    const changes = await this.git(['log', '--format=%s', '-n', '30', `${commit}..origin/main`]).catch(() => '');
    const at = Date.parse(await this.git(['log', '-1', '--format=%cI', commit]).catch(() => ''));
    const state = await run(SYSTEMCTL, ['show', UNIT, '-p', 'ActiveState', '-p', 'Result'], { timeout: 8000 }).then(
      (r) => r.stdout,
      () => '',
    );
    const updating = /ActiveState=(activating|active|reloading)/.test(state);
    if (!updating && /ActiveState=failed/.test(state)) message = 'De vorige update is mislukt; RawendOS draait verder op de oude versie. Meer weten: journalctl -u rawendos-update';
    return { installed: true, version: commit.slice(0, 7), builtAt: Number.isFinite(at) ? at : null, changes: changes ? changes.split('\n') : [], updating, message };
  }

  async update() {
    if (!this.appDir) throw new HostingError('RawendOS is hier niet met deploy/install.sh geïnstalleerd.', 409, 'not_installed');
    await run('sudo', ['-n', SYSTEMCTL, 'start', '--no-block', UNIT], { timeout: 10_000 }).catch(() => {
      throw new HostingError('De agent mag de update niet starten. Draai deploy/install.sh nog eens op de server.', 403, 'no_sudo');
    });
    return { ok: true };
  }
}

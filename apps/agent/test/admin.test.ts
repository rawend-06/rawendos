import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileManager } from '../src/admin/files';
import { parseAptUpgradable, parseJournal } from '../src/admin/maintenance';
import { TerminalManager } from '../src/admin/terminal';
import { exists } from '../src/hosting/files';

let base: string;
let home: string;
let files: FileManager;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'rawendos-files-'));
  home = join(base, 'home');
  await mkdir(join(home, 'docs'), { recursive: true });
  await writeFile(join(home, 'docs', 'notitie.txt'), 'hallo');
  await writeFile(join(base, 'geheim.txt'), 'niet zichtbaar');
  files = new FileManager([home], join(base, 'trash'), 'demo');
  await files.init();
});
afterEach(() => rm(base, { recursive: true, force: true }));

describe('bestanden', () => {
  it('toont mappen eerst en weigert paden buiten de hoofdmap', async () => {
    await writeFile(join(home, 'a.txt'), 'x');
    const list = await files.list(home);
    expect(list.entries.map((e) => e.name)).toEqual(['docs', 'a.txt']);
    expect(list.parent).toBeNull();
    await expect(files.list(join(home, '..'))).rejects.toThrow(/Buiten/);
    await expect(files.read(join(base, 'geheim.txt'))).rejects.toThrow(/Buiten/);
  });

  it('volgt geen symlink naar buiten', async () => {
    try {
      await symlink(base, join(home, 'ontsnap'), 'dir');
    } catch {
      return; // geen rechten voor symlinks (Windows)
    }
    await expect(files.read(join(home, 'ontsnap', 'geheim.txt'))).rejects.toThrow(/Buiten/);
  });

  it('bewaart niet over een intussen gewijzigd bestand', async () => {
    const path = join(home, 'docs', 'notitie.txt');
    const content = await files.read(path);
    await files.write(path, 'nieuw', content.modifiedAt);
    expect(await readFile(path, 'utf8')).toBe('nieuw');
    await expect(files.write(path, 'oud', content.modifiedAt - 60_000)).rejects.toThrow(/intussen gewijzigd/);
  });

  it('maakt, uploadt, hernoemt en zoekt', async () => {
    await files.create(home, 'nieuw', 'dir');
    await expect(files.create(home, 'nieuw', 'dir')).rejects.toThrow(/bestaat al/);
    await expect(files.create(home, '../x', 'file')).rejects.toThrow(/Ongeldige naam/);
    await files.upload(join(home, 'nieuw'), 'sub/foto.jpg', Readable.from(Buffer.from('jpg')), 1024);
    expect(await exists(join(home, 'nieuw', 'sub', 'foto.jpg'))).toBe(true);
    await expect(files.upload(home, '../uit.txt', Readable.from(Buffer.from('x')), 1024)).rejects.toThrow();
    await files.move(join(home, 'nieuw'), join(home, 'docs', 'verplaatst'));
    const found = await files.search(home, 'foto');
    expect(found.entries.map((e) => e.name)).toEqual(['foto.jpg']);
  });

  it('prullenbak: verwijderen, terugzetten en leegmaken', async () => {
    const path = join(home, 'docs', 'notitie.txt');
    const item = await files.trash(path);
    expect(await exists(path)).toBe(false);
    expect(await files.trashList()).toHaveLength(1);
    await files.restore(item.id);
    expect(await readFile(path, 'utf8')).toBe('hallo');

    await files.trash(path);
    await writeFile(path, 'tweede');
    const [again] = await files.trashList();
    await files.restore(again!.id);
    expect(await readFile(join(home, 'docs', 'notitie (teruggezet).txt'), 'utf8')).toBe('hallo');

    await files.trash(join(home, 'docs'));
    expect((await files.emptyTrash()).removed).toBe(1);
    await expect(files.trash(home)).rejects.toThrow(/hoofdmap/);
  });
});

describe('terminal (demo)', () => {
  it('opent, geeft uitvoer door en sluit', async () => {
    const terms = new TerminalManager('demo', home);
    const session = terms.create({ kind: 'host' });
    const out: string[] = [];
    let exitReason = '';
    const link = terms.attach(session.id, (m) => (m.type === 'output' ? out.push(m.data) : (exitReason = m.reason)));
    await new Promise((r) => setTimeout(r, 80));
    link.input('whoami\r');
    expect(out.join('')).toContain('demo');
    terms.close(session.id, 'klaar');
    expect(exitReason).toBe('klaar');
    expect(terms.list()).toHaveLength(0);
  });

  it('sluit vanzelf na inactiviteit', async () => {
    const terms = new TerminalManager('demo', home, 50);
    terms.create({ kind: 'host' });
    await new Promise((r) => setTimeout(r, 120));
    expect(terms.list()).toHaveLength(0);
  });
});

describe('onderhoud', () => {
  it('leest apt en journalctl', () => {
    const updates = parseAptUpgradable('Listing...\nopenssl/noble-updates 3.0.13-0ubuntu3.5 amd64 [upgradable from: 3.0.13-0ubuntu3.4]\n');
    expect(updates).toEqual([{ name: 'openssl', to: '3.0.13-0ubuntu3.5', from: '3.0.13-0ubuntu3.4' }]);
    const [line] = parseJournal('2026-12-17T10:00:00+0100 server sshd[1]: hallo');
    expect(line).toEqual({ t: Date.parse('2026-12-17T10:00:00+01:00'), text: 'sshd[1]: hallo' });
  });
});

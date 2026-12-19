import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';

const PAGE = '<!doctype html><title>RawendOS</title>';
const SCRIPT = 'console.log("rawendos");';
let app: FastifyInstance;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'rawendos-web-'));
  await mkdir(join(dir, 'assets'));
  for (const [name, text] of [['index.html', PAGE], ['assets/app-1.js', SCRIPT]] as const) {
    await writeFile(join(dir, name), text);
    await writeFile(join(dir, `${name}.gz`), gzipSync(text));
  }
  await writeFile(join(dir, 'assets/klein-1.js'), SCRIPT);
  ({ app } = await buildApp({ env: 'test', dataDir: ':memory:', webDist: dir, cookieSecure: false }));
});
afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const get = (url: string, encoding?: string) => app.inject({ method: 'GET', url, headers: encoding ? { 'accept-encoding': encoding } : {} });

describe('frontend', () => {
  it('stuurt gecomprimeerde bestanden met het juiste type en de juiste cache', async () => {
    const script = await get('/assets/app-1.js', 'gzip, deflate');
    expect(script.headers).toMatchObject({ 'content-encoding': 'gzip', 'cache-control': 'public, max-age=31536000, immutable' });
    expect(script.headers['content-type']).toContain('javascript');
    expect(gunzipSync(script.rawPayload).toString()).toBe(SCRIPT);

    // De pagina zelf mag nooit blijven hangen in de cache, ook niet gecomprimeerd of via een pad van de app.
    for (const url of ['/', '/agenda']) {
      const page = await get(url, 'gzip');
      expect(page.headers, url).toMatchObject({ 'content-encoding': 'gzip', 'cache-control': 'no-cache' });
      expect(page.headers['content-type'], url).toContain('text/html');
      expect(gunzipSync(page.rawPayload).toString(), url).toBe(PAGE);
    }
  });

  it('valt terug op het gewone bestand', async () => {
    for (const res of [await get('/assets/app-1.js'), await get('/assets/klein-1.js', 'gzip')]) {
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-encoding']).toBeUndefined();
      expect(res.body).toBe(SCRIPT);
    }
  });
});

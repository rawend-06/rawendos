import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { HostingConfig } from './config';
import { exists } from './files';

/**
 * DEMO: zet een paar voorbeeldprojecten klaar in apps/agent/.demo, zodat je
 * "Bestaand project koppelen" kan uitproberen. Wordt alleen in demo-modus gebruikt.
 */
export async function seedDemo(config: HostingConfig) {
  const files: Record<string, Record<string, string>> = {
    [join(config.sitesDir, 'portfolio')]: {
      'index.html': '<!doctype html><title>Portfolio</title><h1>Mijn portfolio (demo)</h1>',
      'style.css': 'body{font-family:system-ui}',
    },
    [join(config.sitesDir, 'vakantie-planner')]: {
      'docker-compose.yml': 'services:\n  web:\n    build: .\n    ports:\n      - "8090:3000"\n  db:\n    image: postgres:16\n',
      Dockerfile: 'FROM node:22-alpine\nWORKDIR /app\nCOPY . .\nCMD ["node","server.js"]\n',
      '.env': 'GEHEIM=niet-overschrijven\n',
    },
    [join(config.homeDir, 'todo-app')]: {
      'package.json': JSON.stringify({ name: 'todo-app', scripts: { build: 'vite build' }, devDependencies: { vite: '^7.0.0', react: '^19.0.0' } }, null, 2),
      'index.html': '<!doctype html><title>Todo</title><div id=root></div>',
    },
    [join(config.homeDir, 'oude-blog')]: {
      'index.html': '<!doctype html><title>Blog</title><h1>Oude blog (demo)</h1>',
    },
  };
  for (const [dir, content] of Object.entries(files)) {
    if (await exists(dir)) continue;
    await mkdir(dir, { recursive: true });
    for (const [file, text] of Object.entries(content)) await writeFile(join(dir, file), text);
  }
}

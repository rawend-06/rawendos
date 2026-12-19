// Zet naast elk groot tekstbestand van de frontend een gecomprimeerde versie (.gz en .br).
// De API stuurt die rechtstreeks door: op http (thuisnetwerk) gzip, op https ook brotli.
// Draait na `vite build`: node scripts/compress-web.mjs [map]
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const dir = path.resolve(process.argv[2] ?? fileURLToPath(new URL('../apps/web/dist', import.meta.url)));
const gz = promisify(gzip);
const br = promisify(brotliCompress);
const TEXT = /\.(js|css|html|svg|webmanifest)$/;
const MIN_SIZE = 1024;

const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile() && TEXT.test(f.name)).map((f) => path.join(f.parentPath, f.name));
let before = 0;
let after = 0;
await Promise.all(
  files.map(async (file) => {
    const data = await readFile(file);
    if (data.length < MIN_SIZE) return;
    const [g, b] = await Promise.all([gz(data, { level: 9 }), br(data, { params: { [constants.BROTLI_PARAM_SIZE_HINT]: data.length } })]);
    await Promise.all([writeFile(`${file}.gz`, g), writeFile(`${file}.br`, b)]);
    before += data.length;
    after += g.length;
  }),
);
console.log(`Frontend gecomprimeerd: ${Math.round(before / 1000)} kB → ${Math.round(after / 1000)} kB (gzip)`);

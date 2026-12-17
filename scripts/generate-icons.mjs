// Maakt favicon en app-iconen (PWA, iPhone, Android) uit apps/web/brand/logo-mark.svg.
// Gebruik: npm run icons
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const brand = path.join(root, 'apps/web/brand');
const out = path.join(root, 'apps/web/public');
const mark = fs.readFileSync(path.join(brand, 'logo-mark.svg'), 'utf8');

/** Zelfde logo, maar met een volledig gevulde achtergrond en kleiner symbool (veilige zone voor maskers). */
function fullBleed(scale) {
  const [, before, rest] = mark.match(/^([\s\S]*?)<!--tile-->[\s\S]*?<!--\/tile-->([\s\S]*)$/) ?? [];
  if (!before) throw new Error('Markeringen <!--tile--> ontbreken in logo-mark.svg');
  const glyph = rest.replace(/<\/svg>\s*$/, '');
  const offset = 32 - 32 * scale;
  return `${before}<rect width="64" height="64" fill="url(#tile)"/><rect width="64" height="64" fill="url(#shine)"/>
  <g transform="translate(${offset} ${offset}) scale(${scale})">${glyph}</g></svg>`;
}

function png(svg, size, file) {
  const data = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  console.log('  ', path.relative(root, file), `${size}px`);
}

fs.copyFileSync(path.join(brand, 'logo-mark.svg'), path.join(out, 'favicon.svg'));
console.log('   apps/web/public/favicon.svg');
png(mark, 192, path.join(out, 'icons/icon-192.png'));
png(mark, 512, path.join(out, 'icons/icon-512.png'));
png(fullBleed(0.78), 512, path.join(out, 'icons/maskable-512.png'));
// iPhone rondt de hoeken zelf af: volledig gevuld, symbool iets groter.
png(fullBleed(0.86), 180, path.join(out, 'apple-touch-icon.png'));
png(mark, 48, path.join(out, 'favicon-48.png'));

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'icons');
const logoSrc = readFileSync(join(ROOT, 'public', 'logo.svg'));
const maskableSrc = readFileSync(join(ROOT, 'public', 'logo-maskable.svg'));

const jobs = [
  ['icon-192.png', logoSrc, 192],
  ['icon-512.png', logoSrc, 512],
  ['icon-180.png', logoSrc, 180],
  ['favicon.png', logoSrc, 64],
  ['icon-maskable-512.png', maskableSrc, 512],
];

for (const [name, svg, size] of jobs) {
  await sharp(svg).resize(size, size).png().toFile(join(OUT, name));
  console.log('✓', name);
}

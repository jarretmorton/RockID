// Renders the Android home-screen icons (icon-android-192.png and
// icon-android-512.png) from icon.svg, so the vector and the rasters can't
// drift. Run it from the repo root after icon.svg changes:
//
//   node scripts/android-icons.mjs [--grid N]
//
// Needs Playwright with Chromium (it rasterises the SVG in the browser, the
// renderer the icon is designed for). --grid N keeps pixel art crisp: the
// mark is scaled so each of the N viewBox units is a whole number of pixels.
//
// Android masks a home-screen icon (circle, squircle, ...), so the mark is
// the same SVG, centred on the tile, scaled down until its furthest ink is
// 0.355 of the tile width from the centre. Android's maskable safe zone is a
// circle of radius 0.40, so nothing is clipped. The tile colour fills the
// whole square (full bleed); the manifest declares these "any maskable".
// This is the rule HarkenJot settled on after letters were cut on a phone.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

// require, not import, so a global Playwright is found too (NODE_PATH).
const { chromium } = createRequire(import.meta.url)('playwright');

const INK_RADIUS = 0.355;
const grid = Number(process.argv[process.argv.indexOf('--grid') + 1]) || 0;
const svg = readFileSync('icon.svg', 'utf8');

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<canvas></canvas>');
for (const size of [192, 512]) {
  const png = await page.evaluate(async ({ svg, size, grid, INK_RADIUS }) => {
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const c = document.querySelector('canvas');
    // 1. Measure the ink at full size: every pixel that isn't the tile colour.
    const M = 1024; c.width = c.height = M;
    let g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, M, M);
    const d = g.getImageData(0, 0, M, M).data;
    const tile = [d[0], d[1], d[2]];
    let far = 0;
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
      const i = (y * M + x) * 4;
      if (Math.abs(d[i] - tile[0]) + Math.abs(d[i + 1] - tile[1]) + Math.abs(d[i + 2] - tile[2]) > 24) {
        far = Math.max(far, Math.hypot(x + 0.5 - M / 2, y + 0.5 - M / 2));
      }
    }
    // 2. Scale so the furthest ink sits at INK_RADIUS of the width.
    let drawn = size * (INK_RADIUS * M / far);
    if (grid) drawn = Math.floor(drawn / grid) * grid; // whole pixels per unit
    const off = grid ? Math.round((size - drawn) / 2 / (drawn / grid)) * (drawn / grid) : (size - drawn) / 2;
    c.width = c.height = size;
    g = c.getContext('2d');
    g.imageSmoothingEnabled = !grid;
    g.fillStyle = `rgb(${tile.join(',')})`;
    g.fillRect(0, 0, size, size);
    g.drawImage(img, off, off, drawn, drawn);
    return { url: c.toDataURL('image/png'), radius: (far / M) * (drawn / size) };
  }, { svg, size, grid, INK_RADIUS });
  writeFileSync(`icon-android-${size}.png`, Buffer.from(png.url.split(',')[1], 'base64'));
  console.log(`icon-android-${size}.png: ink reaches ${png.radius.toFixed(3)} of the width from the centre`);
}
await browser.close();

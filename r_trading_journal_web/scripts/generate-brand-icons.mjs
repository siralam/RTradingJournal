// Brand icon generator — the single, reproducible source for the browser
// favicon + PWA icons under `public/` and `admin/public/`.
//
// The in-app logo lives in `src/components/ds/BrandMark.tsx` (the "Solid
// Ledger" glyph). Static favicon/PWA assets must be pre-rendered binaries, so
// the SAME glyph geometry is duplicated here on purpose — this script is the
// documented way to regenerate the assets whenever the glyph changes. Keep the
// path/mask geometry below in sync with `BrandMark.tsx`.
//
// Usage (playwright is NOT a project dependency — install it ad hoc):
//   cd r_trading_journal_web
//   npm i --no-save playwright
//   node scripts/generate-brand-icons.mjs
//
// It rasterizes each icon at exact pixel size (Chromium, deviceScaleFactor 1,
// transparent background) and writes an embedded-PNG `.ico`. The two
// home-screen icons (apple-touch, maskable) are rendered OPAQUE (white
// background) because iOS flattens transparency to black and the maskable spec
// requires a full-bleed opaque image; every other icon is transparent so the
// book reads correctly on any browser-tab colour.

import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIRS = [
  resolve(WEB_ROOT, 'public'),
  resolve(WEB_ROOT, 'admin/public'),
];

// Brand blue = the light-mode `--color-primary` / `--blue-600` token value
// (globals.css). Static assets can't read CSS custom properties, so it is
// inlined here; update this if the brand primary ever changes.
const BLUE = '#2563eb';

// The "Solid Ledger" glyph, self-contained: a white fill bounded to the book
// shape, then the blue book on top with the spine + R carved out (mask) so they
// reveal the white beneath. `markM` = size of the 24-unit glyph box within the
// 100-unit canvas. Mirror of `BrandMark.tsx`.
function glyph(markM) {
  const off = (100 - markM) / 2;
  return `
  <svg x="${off}" y="${off}" width="${markM}" height="${markM}" viewBox="0 0 24 24">
    <defs>
      <clipPath id="c"><rect x="2.4" y="2.4" width="19.2" height="19.2" rx="4.4"/></clipPath>
      <mask id="m">
        <rect x="0" y="0" width="24" height="24" fill="white"/>
        <g fill="none" stroke="#909090" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" clip-path="url(#c)">
          <path d="M6 19.1 L9.6 14.6 L11.2 16.2 L20.9 7"/><path d="M18.8 7 H20.9 V9.1"/>
        </g>
        <line x1="6" y1="1.5" x2="6" y2="22.5" stroke="black" stroke-width="1.6"/>
        <g fill="none" stroke="black" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M11.5 7.9 V16.9"/><path d="M11.5 7.9 H14.1 a2.6 2.6 0 0 1 0 5.2 H11.5"/><path d="M14.4 13.1 L17 16.9"/>
        </g>
      </mask>
    </defs>
    <rect x="1.5" y="1.5" width="21" height="21" rx="5.2" fill="#fff"/>
    <rect x="1.5" y="1.5" width="21" height="21" rx="5.2" fill="${BLUE}" mask="url(#m)"/>
  </svg>`;
}

function iconSvg(markM, px, bg) {
  const backdrop = bg ? `<rect width="100" height="100" fill="${bg}"/>` : '';
  const size = px ? `width="${px}" height="${px}"` : `width="100" height="100"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 100 100">${backdrop}${glyph(markM)}</svg>`;
}
function html(svg) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:transparent}svg{display:block}</style></head><body>${svg}</body></html>`;
}

// bg: null = transparent; '#fff' = opaque white (home-screen icons).
const targets = [
  { name: 'favicon-16', px: 16, markM: 96, bg: null },
  { name: 'favicon-32', px: 32, markM: 96, bg: null },
  { name: 'favicon-48', px: 48, markM: 96, bg: null },
  { name: 'icon-192', px: 192, markM: 92, bg: null },
  { name: 'icon-512', px: 512, markM: 92, bg: null },
  { name: 'apple-touch-icon', px: 180, markM: 84, bg: '#fff' },
  { name: 'icon-maskable-512', px: 512, markM: 74, bg: '#fff' },
];

function buildIco(pngByName) {
  const items = [16, 32, 48].map((s) => ({
    s,
    buf: pngByName[`favicon-${s}`],
  }));
  const n = items.length;
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(n, 4);
  const dir = Buffer.alloc(16 * n);
  let off = 6 + 16 * n;
  items.forEach((it, i) => {
    const o = 16 * i;
    dir[o] = it.s;
    dir[o + 1] = it.s;
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(it.buf.length, o + 8);
    dir.writeUInt32LE(off, o + 12);
    off += it.buf.length;
  });
  return Buffer.concat([head, dir, ...items.map((i) => i.buf)]);
}

const browser = await chromium.launch();
const pngByName = {};
for (const t of targets) {
  const page = await browser.newPage({
    viewport: { width: t.px, height: t.px },
    deviceScaleFactor: 1,
  });
  await page.setContent(html(iconSvg(t.markM, t.px, t.bg)), {
    waitUntil: 'load',
  });
  const buf = await page.screenshot({ omitBackground: true });
  pngByName[t.name] = buf;
  await page.close();
}
await browser.close();

const favSvg = iconSvg(96, null, null) + '\n';
const ico = buildIco(pngByName);
for (const dir of OUT_DIRS) {
  writeFileSync(resolve(dir, 'favicon.svg'), favSvg);
  writeFileSync(resolve(dir, 'favicon.ico'), ico);
  for (const t of targets) {
    if (t.name.startsWith('favicon-')) continue; // .ico only, not shipped as PNG
    writeFileSync(resolve(dir, `${t.name}.png`), pngByName[t.name]);
  }
}
console.log('brand icons regenerated into:', OUT_DIRS.join(', '));

// 앱 아이콘 PNG 일괄 생성: node scripts/make-icons.mjs  (web/ 에 @resvg/resvg-js devDependency 필요)
// 원본: design/icon/icon-full.svg, icon-foreground.svg
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'web', 'package.json'));
const { Resvg } = require('@resvg/resvg-js');

const BG = '#232036';
const icon = path.join(root, 'design/icon');
const res = path.join(root, 'web/android/app/src/main/res');
const pub = path.join(root, 'web/public');
const full = fs.readFileSync(path.join(icon, 'icon-full.svg'), 'utf8');
const fg = fs.readFileSync(path.join(icon, 'icon-foreground.svg'), 'utf8');

const render = (svg, w, h = w) =>
  new Resvg(svg, { fitTo: { mode: 'width', value: w }, font: { loadSystemFonts: false } }).render().asPng();
const write = (file, buf) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, buf); };

// 변형: 모서리 둥근 사각(원본) / 풀블리드 정사각 / 원형
const bleed = full.replace('rx="34" fill="#232036"', 'rx="0" fill="#232036"')
  .replace(/<rect x="8" y="6"[^>]*\/>/, '');
const round = full.replace('rx="34" fill="#232036"', 'rx="75" fill="#232036"')
  .replace(/<rect x="8" y="6"[^>]*\/>/, '');
// 원형은 아트워크까지 원 안으로 클립
const roundClipped = round
  .replace('</defs>', '<clipPath id="rc"><circle cx="75" cy="75" r="75"/></clipPath></defs>')
  .replace('<g id="art">', '<g clip-path="url(#rc)"><g id="art">')
  .replace(/<\/g>\s*<\/svg>\s*$/, '</g></g></svg>');

// Android 레거시/적응형
const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, m] of Object.entries(dens)) {
  const dir = path.join(res, `mipmap-${d}`);
  write(path.join(dir, 'ic_launcher.png'), render(full, 48 * m));
  write(path.join(dir, 'ic_launcher_round.png'), render(roundClipped, 48 * m));
  write(path.join(dir, 'ic_launcher_foreground.png'), render(fg, 108 * m));
}

// 스플래시: #232036 배경 + 가운데 카드/하트
const inner = fg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const splash = (w, h) => {
  const s = Math.round(Math.min(w, h) * 0.75);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<rect width="${w}" height="${h}" fill="${BG}"/>
<svg x="${(w - s) / 2}" y="${(h - s) / 2}" width="${s}" height="${s}" viewBox="0 0 108 108">${inner}</svg></svg>`;
};
const splashes = {
  'drawable/splash.png': [480, 320],
  'drawable-land-mdpi': [480, 320], 'drawable-land-hdpi': [800, 480], 'drawable-land-xhdpi': [1280, 720],
  'drawable-land-xxhdpi': [1600, 960], 'drawable-land-xxxhdpi': [1920, 1280],
  'drawable-port-mdpi': [320, 480], 'drawable-port-hdpi': [480, 800], 'drawable-port-xhdpi': [720, 1280],
  'drawable-port-xxhdpi': [960, 1600], 'drawable-port-xxxhdpi': [1280, 1920],
};
for (const [k, [w, h]] of Object.entries(splashes)) {
  const file = k.endsWith('.png') ? path.join(res, k) : path.join(res, k, 'splash.png');
  write(file, render(splash(w, h), w));
}

// 스토어 / 웹
write(path.join(icon, 'play-store-512.png'), render(bleed, 512));
write(path.join(pub, 'favicon.svg'), full);
write(path.join(pub, 'favicon-192.png'), render(full, 192));
write(path.join(pub, 'apple-touch-icon.png'), render(bleed, 180));
console.log('icons generated');

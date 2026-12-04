// 구글 플레이 스토어 스크린샷·그래픽 생성.
//   cd web && node ../scripts/make-store-shots.mjs
// 1) web/e2e/store-shots.spec.ts 로 목(mock) 모드 앱 화면을 360×620 css(×3) 로 캡처 (임시 폴더)
// 2) 위에 캡션 띠를 붙여 docs/play-store/screenshots/*.png (1080×2160, 비율 2:1) 로 합성
// 3) docs/play-store/feature-graphic-1024x500.png 생성
// 시스템 크롬(/usr/bin/google-chrome)과 Noto Sans CJK 폰트를 쓴다 (playwright.config.ts 와 동일).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../web/node_modules/@playwright/test/index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'docs/play-store');
const shotDir = path.join(outDir, 'screenshots');
mkdirSync(shotDir, { recursive: true });

const raw = mkdtempSync(path.join(tmpdir(), 'nipick-raw-'));
execFileSync('npx', ['playwright', 'test', 'e2e/store-shots.spec.ts', '--reporter=line'], {
  cwd: path.join(root, 'web'), stdio: 'inherit',
  env: { ...process.env, STORE_SHOTS: '1', STORE_RAW_DIR: raw },
});

const b64 = (f) => readFileSync(f).toString('base64');
const icon = `data:image/png;base64,${b64(path.join(root, 'design/icon/play-store-512.png'))}`;

const CAPTIONS = [
  ['1-lobby', '폰만 있으면', '바로 시작'],
  ['2-choosing', '친구 마음을', '맞혀 봐'],
  ['3-reveal', '누가', '틀렸을까?'],
  ['4-ended', '너 마음 제일 잘 아는', '사람은?'],
  ['5-guide', '링크로 참여', '설치는 필요 없어요'],
];

const FONT = `'Pretendard','Noto Sans KR','Noto Sans CJK KR',sans-serif`;
const BASE = `*{box-sizing:border-box;margin:0}body{font-family:${FONT};background:#232036;color:#fff;overflow:hidden}
.coral{color:#FF6B5B}.purple{color:#9D89FF}`;

const shotHtml = (img, l1, l2) => `<!doctype html><meta charset=utf-8><style>${BASE}
body{width:360px;height:720px;position:relative;background:radial-gradient(120% 60% at 50% 0%,#3A3466 0%,#232036 70%)}
.cap{height:100px;display:flex;flex-direction:column;justify-content:center;align-items:center;font-size:25px;font-weight:900;line-height:1.2;letter-spacing:-0.02em;text-align:center}
.cap span:first-child{color:#FFD54A}
.ph{position:absolute;left:14px;right:14px;top:100px;bottom:0;border-radius:22px 22px 0 0;overflow:hidden;border:2px solid #4B4580;border-bottom:0;box-shadow:0 -4px 30px rgba(0,0,0,.35)}
.ph img{width:100%;display:block}</style>
<div class=cap><span>${l1}</span><span>${l2}</span></div><div class=ph><img src="${img}"></div>`;

const featureHtml = `<!doctype html><meta charset=utf-8><style>${BASE}
body{width:1024px;height:500px;position:relative;background:radial-gradient(70% 120% at 20% 40%,#3F3873 0%,#232036 75%)}
.suit{position:absolute;font-size:150px;font-weight:900;opacity:.07}
.card{position:absolute;width:190px;height:260px;border-radius:22px;display:flex;align-items:center;justify-content:center;font-size:130px;font-weight:900;border:5px solid rgba(255,255,255,.25);box-shadow:0 14px 0 rgba(0,0,0,.25)}
.a{background:linear-gradient(#FF8272,#FF6B5B);right:250px;top:110px;transform:rotate(-9deg)}
.b{background:linear-gradient(#8E78FF,#7B61FF);right:70px;top:150px;transform:rotate(8deg)}
.ico{position:absolute;left:70px;top:70px;width:120px;height:120px;border-radius:28px;box-shadow:0 8px 24px rgba(0,0,0,.4)}
h1{position:absolute;left:70px;top:205px;font-size:112px;font-weight:900;letter-spacing:-0.04em;line-height:1}
.tag{position:absolute;left:74px;top:350px;font-size:38px;font-weight:800;color:#D8D3F2;letter-spacing:-0.02em}
.tag b{color:#FFD54A}</style>
<div class=suit style="left:420px;top:-30px">♠</div><div class=suit style="left:560px;top:330px">♥</div><div class=suit style="left:880px;top:20px">♦</div>
<img class=ico src="${icon}"><h1><span class=coral>니픽</span><span class=purple>내픽</span></h1>
<div class=tag>너 마음 맞히기 <b>밸런스게임</b></div>
<div class="card a">A</div><div class="card b">B</div>`;

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 720 }, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  for (const [i, [name, l1, l2]] of CAPTIONS.entries()) {
    const img = `data:image/png;base64,${b64(path.join(raw, `${name}.png`))}`;
    await page.setContent(shotHtml(img, l1, l2));
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(shotDir, `phone-${String(i + 1).padStart(2, '0')}.png`) });
  }
  const fctx = await browser.newContext({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
  const fp = await fctx.newPage();
  await fp.setContent(featureHtml);
  await fp.waitForTimeout(200);
  await fp.screenshot({ path: path.join(outDir, 'feature-graphic-1024x500.png') });
} finally {
  await browser.close();
  rmSync(raw, { recursive: true, force: true });
}
console.log('done:', outDir);

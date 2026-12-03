import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const NAMES = ['가나', '다라', '마바'];

async function setup(context: BrowserContext) {
  const host = await context.newPage();
  await host.goto('/?mock=1#/');
  await host.getByTestId('create-room').click();
  const url = (await host.getByTestId('join-url').innerText()).trim();
  const players: Record<string, Page> = {};
  for (const name of NAMES) {
    const p = await context.newPage();
    await p.setViewportSize({ width: 390, height: 800 });
    await p.goto(url);
    await p.getByTestId('name-input').fill(name);
    await p.getByTestId('join-btn').click();
    await expect(p.getByText(`${name}님, 입장했어요`)).toBeVisible();
    players[name] = p;
  }
  for (const name of NAMES) await expect(host.getByTestId('player-list')).toContainText(name);
  await host.getByTestId('per-target-select').selectOption('1');
  return { host, players };
}

test('종료 화면: 1등, 순위, 명장면, 결과 링크 공유/결과 페이지 (방장/참여자)', async ({ context }) => {
  test.setTimeout(90_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  // 모든 탭: Web Share 를 가로채서 호출 인자를 기록
  await context.addInitScript(() => {
    (window as unknown as { __shared: unknown[] }).__shared = [];
    (navigator as unknown as { share: (d: unknown) => Promise<void> }).share = async (d) => {
      (window as unknown as { __shared: unknown[] }).__shared.push(d);
    };
  });
  const { host, players } = await setup(context);
  await host.getByTestId('start-game').click();

  // 라운드 1: 모두 A (전원 정답) / 라운드 2: 대상자 A, 나머지 B (전원 오답) / 라운드 3: 한 명만 정답
  for (let t = 0; t < 3; t++) {
    await expect(host.getByTestId('intro-target')).toBeVisible();
    const target = ((await host.getByTestId('intro-target').innerText()).replace('!', '')).trim();
    await host.getByTestId('show-question').click();
    await expect(host.locator('.ab')).toBeVisible();
    const others = NAMES.filter((n) => n !== target);
    await players[target].getByTestId('choice-A').click();
    for (const [i, name] of others.entries()) {
      const pick = t === 0 ? 'A' : t === 1 ? 'B' : i === 0 ? 'A' : 'B';
      await players[name].getByTestId(`choice-${pick}`).click();
    }
    await expect(host.getByTestId('all-submitted')).toBeVisible();
    await host.getByTestId('reveal').click();
    await host.getByTestId('to-talk').click();
    await host.getByTestId('next').click();
  }

  // 방장 종료 화면
  await expect(host.getByTestId('winner-headline')).toHaveText(/너 마음 제일 잘 아는 사람/);
  await expect(host.getByTestId('winner-names')).not.toBeEmpty();
  await expect(host.getByTestId('ranking')).toBeVisible();
  await expect(host.getByTestId('ranking')).not.toContainText('독심술사');
  await expect(host.locator('.rank-title')).toHaveCount(0);
  await expect(host.getByTestId('highlights')).toBeVisible();
  await expect(host.getByTestId('highlight-fooled')).toContainText('모두를 속인 순간');
  await expect(host.getByTestId('highlight-telepathy')).toContainText('완벽한 텔레파시');
  await expect(host.getByTestId('share-result')).toBeEnabled({ timeout: 15_000 });
  await expect(host.getByTestId('share-result')).toHaveText('결과 공유하기');
  await expect(host.getByTestId('share-card')).toHaveCount(0);
  await expect(host.getByTestId('save-image')).toHaveText('이미지로 저장');
  await expect(host.getByTestId('open-result')).toHaveCount(0);
  await expect(host.getByTestId('play-again')).toBeVisible();

  // 참여자 종료 화면: 내 순위/점수, 공유 버튼
  for (const name of NAMES) {
    const p = players[name];
    await expect(p.getByTestId('my-award-score')).toContainText('점');
    await expect(p.getByTestId('my-rank')).toContainText('등');
    await expect(p.getByTestId('winner-headline')).toHaveText(/너 마음 제일 잘 아는 사람/);
    await expect(p.getByTestId('share-result')).toBeEnabled({ timeout: 15_000 });
    await expect(p.getByTestId('save-image')).toBeVisible();
    await expect(p.getByTestId('open-result')).toHaveCount(0);
    await expect(p.getByTestId('highlights')).toBeVisible();
    await expect(p.locator('.my-title')).toHaveCount(0);
    expect(await p.getByTestId('winner-names').innerText()).toBe(await host.getByTestId('winner-names').innerText());
  }

  // 결과 공유: 이미지가 아니라 링크를 Web Share 로 넘긴다 (다운로드/미리보기 모달 없음)
  let downloads = 0;
  host.on('download', () => { downloads += 1; });
  await host.getByTestId('share-result').click();
  await expect.poll(() => host.evaluate(() => (window as unknown as { __shared: unknown[] }).__shared.length)).toBe(1);
  const shared = (await host.evaluate(() => (window as unknown as { __shared: Record<string, string>[] }).__shared))[0];
  expect(shared.url).toContain('#/r/');
  expect(shared.title).toBe('니픽내픽');
  expect(shared.text).toContain('니픽내픽 결과: 너 마음 제일 잘 아는 사람은');
  expect(downloads).toBe(0);
  await expect(host.getByRole('dialog')).toHaveCount(0);

  // Web Share 가 없는 환경(카카오톡 인앱 브라우저 등): 링크 복사 + 작은 안내만
  await host.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); });
  await host.getByTestId('share-result').click();
  await expect(host.getByTestId('share-toast')).toHaveText('결과 링크를 복사했어요. 단톡방에 붙여넣어 주세요');
  expect(await host.evaluate(() => navigator.clipboard.readText())).toBe(shared.url);
  await expect(host.getByRole('dialog')).toHaveCount(0);
  expect(downloads).toBe(0);

  // 결과 페이지: 로그인 없이 새 탭에서 링크로 열기
  const id = shared.url.split('/r/')[1];
  expect(id).toMatch(/^[a-z0-9]{10}$/);
  await host.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); });

  // "이미지로 저장"(데스크톱): 진짜 PNG 가 내려받아진다
  const dl0 = host.waitForEvent('download');
  await host.getByTestId('save-image').click();
  const file0 = await dl0;
  expect(file0.suggestedFilename()).toMatch(/^nipick-result-\d{8}-\d{4}\.png$/);
  const bytes = readFileSync((await file0.path())!);
  expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  expect(bytes.length).toBeGreaterThan(1000);
  await expect(host.getByTestId('save-image-msg')).toHaveText('이미지를 내려받았어요');
  await expect(host.getByRole('dialog')).toHaveCount(0);
  const hostWinner = await host.getByTestId('winner-names').innerText();
  const viewer = await context.newPage();
  await viewer.setViewportSize({ width: 390, height: 844 });
  await viewer.goto(`/?mock=1#/r/${id}`);
  await expect(viewer.getByTestId('winner-names')).toHaveText(hostWinner);
  await expect(viewer.getByTestId('ranking').locator('li')).toHaveCount(3);
  await expect(viewer.getByTestId('result-pack')).toContainText('맛');
  await expect(viewer.getByTestId('result-date')).toHaveText(/^\d{4}\.\d{2}\.\d{2}$/);
  await expect(viewer.getByTestId('highlights')).toBeVisible();
  await expect(viewer.getByTestId('result-cta')).toContainText('나도 니픽내픽 하러 가기');
  expect(await viewer.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  if (process.env.SHOT_DIR) {
    await viewer.screenshot({ path: `${process.env.SHOT_DIR}/result-390x844.png`, fullPage: true });
    await viewer.setViewportSize({ width: 1280, height: 800 });
    await viewer.screenshot({ path: `${process.env.SHOT_DIR}/result-1280x800.png`, fullPage: true });
    await viewer.setViewportSize({ width: 390, height: 844 });
  }
  // 카카오톡 인앱 브라우저 UA: 내려받지 않고 한 패널(이미지 + 길게 누르기 안내 + 다른 브라우저로 열기)만 보인다
  const cdp = await context.newCDPSession(viewer);
  await cdp.send('Emulation.setUserAgentOverride', {
    userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-S918N Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36 KAKAOTALK 10.4.3',
  });
  let viewerDownloads = 0;
  viewer.on('download', () => { viewerDownloads += 1; });
  await viewer.getByTestId('save-image').click();
  await expect(viewer.getByTestId('save-panel')).toBeVisible();
  await expect(viewer.getByTestId('save-image-msg')).toHaveText("이미지를 길게 눌러 '이미지 저장'을 눌러 주세요");
  await expect(viewer.getByTestId('open-external')).toHaveText('다른 브라우저로 열기');
  expect(await viewer.getByTestId('open-external').getAttribute('href')).toMatch(/^kakaotalk:\/\/web\/openExternal\?url=http/);
  const imgSrc = await viewer.getByTestId('save-panel-img').getAttribute('src');
  expect(imgSrc).toMatch(/^data:image\/png;base64,/);
  const size = await viewer.getByTestId('save-panel-img').evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]);
  expect(size).toEqual([1080, 1350]);
  await viewer.waitForTimeout(500);
  expect(viewerDownloads).toBe(0);
  await expect(viewer.getByRole('dialog')).toHaveCount(0);
  await viewer.getByTestId('result-cta').click();
  await expect(viewer.getByTestId('create-room')).toBeVisible();
  // 없는 id
  await viewer.goto('/?mock=1#/r/zzzzzzzzzz');
  await expect(viewer.getByTestId('result-missing')).toContainText('결과를 찾을 수 없어요');
  await expect(viewer.getByTestId('result-missing')).toContainText('90일');
  await viewer.close();

  // 폰 크기 방장 창에서도 가로로 넘치지 않는다
  await host.setViewportSize({ width: 390, height: 800 });
  expect(await host.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  if (process.env.SHOT) {
    await host.screenshot({ path: '/tmp/host-phone.png', fullPage: true });
    await players['가나'].screenshot({ path: '/tmp/join.png', fullPage: true });
    await host.setViewportSize({ width: 1280, height: 720 });
    await host.screenshot({ path: '/tmp/host-tv.png', fullPage: true });
  }

  // 한 판 더 이후에는 다시 대기실
  await host.getByTestId('play-again').click();
  await expect(host.getByTestId('start-game')).toBeVisible();
  await expect(players['가나'].getByTestId('next-round-wait')).toBeVisible();
  const roomCode = (await host.getByTestId('room-code').innerText()).trim();
  expect(await host.evaluate((c) => (window as unknown as { __wul: { api: { getRoom(c: string): Promise<{ result_id?: string | null } | null> } } }).__wul.api.getRoom(c).then((r) => r?.result_id ?? null), roomCode)).toBeNull();
});

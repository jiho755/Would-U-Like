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
  await expect(host.getByTestId('play-again')).toBeVisible();

  // 참여자 종료 화면: 내 순위/점수, 공유 버튼
  for (const name of NAMES) {
    const p = players[name];
    await expect(p.getByTestId('my-award-score')).toContainText('점');
    await expect(p.getByTestId('my-rank')).toContainText('등');
    await expect(p.getByTestId('winner-headline')).toHaveText(/너 마음 제일 잘 아는 사람/);
    await expect(p.getByTestId('share-result')).toBeEnabled({ timeout: 15_000 });
    await expect(p.getByTestId('open-result')).toBeVisible();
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

  // 결과 페이지: 같은 탭에서 열기 / 로그인 없이 새 탭에서 링크로 열기
  const href = await host.getByTestId('open-result').getAttribute('href');
  expect(href).toMatch(/^#?\/r\/[a-z0-9]{10}$/);
  const id = href!.split('/r/')[1];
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
  // "이미지로 저장"은 결과 페이지에서만, 직접 눌렀을 때: 1080x1350 PNG
  await viewer.evaluate(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); });
  const dl = viewer.waitForEvent('download');
  await viewer.getByTestId('save-image').click();
  expect((await dl).suggestedFilename()).toMatch(/\.png$/);
  const size = await viewer.getByTestId('share-preview').evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]);
  expect(size).toEqual([1080, 1350]);
  await viewer.getByTestId('share-preview-close').click();
  await viewer.getByTestId('result-cta').click();
  await expect(viewer.getByTestId('create-room')).toBeVisible();
  // 없는 id
  await viewer.goto('/?mock=1#/r/zzzzzzzzzz');
  await expect(viewer.getByTestId('result-missing')).toContainText('결과를 찾을 수 없어요');
  await expect(viewer.getByTestId('result-missing')).toContainText('90일');
  await viewer.close();

  // 같은 탭에서 결과 페이지 열기 → 뒤로
  await host.getByTestId('open-result').click();
  await expect(host.getByTestId('result-page')).toBeVisible();
  await expect(host.getByTestId('winner-names')).toHaveText(hostWinner);
  await host.goBack();
  await expect(host.getByTestId('play-again')).toBeVisible();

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

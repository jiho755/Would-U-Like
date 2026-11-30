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

test('종료 화면: 1등 헤드라인, 모두의 칭호, 명장면, 결과 카드 공유 버튼 (방장/참여자)', async ({ context }) => {
  test.setTimeout(90_000);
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
  for (const name of NAMES) await expect(host.getByTestId(`title-${name}`)).not.toBeEmpty();
  const hostTitles = await Promise.all(NAMES.map((n) => host.getByTestId(`title-${n}`).innerText()));
  expect(hostTitles).toContain('독심술사');
  await expect(host.getByTestId('highlights')).toBeVisible();
  await expect(host.getByTestId('highlight-fooled')).toContainText('모두를 속인 순간');
  await expect(host.getByTestId('highlight-telepathy')).toContainText('완벽한 텔레파시');
  await expect(host.getByTestId('share-card')).toBeVisible();
  await expect(host.getByTestId('play-again')).toBeVisible();

  // 참여자 종료 화면: 내 순위/칭호, 방장과 같은 칭호, 공유 버튼
  for (const name of NAMES) {
    const p = players[name];
    await expect(p.getByTestId('my-title')).not.toBeEmpty();
    await expect(p.getByTestId('my-rank')).toContainText('등');
    await expect(p.getByTestId('winner-headline')).toHaveText(/너 마음 제일 잘 아는 사람/);
    await expect(p.getByTestId('share-card')).toBeVisible();
    await expect(p.getByTestId('highlights')).toBeVisible();
    expect(await p.getByTestId('my-title').innerText()).toBe(await host.getByTestId(`title-${name}`).innerText());
    expect(await p.getByTestId('winner-names').innerText()).toBe(await host.getByTestId('winner-names').innerText());
  }

  // 결과 카드: 웹(share 미지원 환경)에서는 PNG 로 내려받고 미리보기를 띄운다
  const download = host.waitForEvent('download');
  await host.getByTestId('share-card').click();
  expect((await download).suggestedFilename()).toMatch(/\.png$/);
  await expect(host.getByTestId('share-preview')).toBeVisible();
  const size = await host.getByTestId('share-preview').evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]);
  expect(size).toEqual([1080, 1350]);
  await host.getByTestId('share-preview-close').click();
  await expect(host.getByTestId('share-preview-modal')).toHaveCount(0);

  // 폰 크기 방장 창에서도 가로로 넘치지 않는다
  await host.setViewportSize({ width: 390, height: 800 });
  expect(await host.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  if (process.env.SHOT) {
    await host.screenshot({ path: '/tmp/host-phone.png', fullPage: true });
    await players['가나'].screenshot({ path: '/tmp/join.png', fullPage: true });
    await host.setViewportSize({ width: 1280, height: 720 });
    await host.screenshot({ path: '/tmp/host-tv.png', fullPage: true });
    await host.getByTestId('share-card').click();
    await host.getByTestId('share-preview').screenshot({ path: '/tmp/card.png' });
    await host.getByTestId('share-preview-close').click();
  }

  // 한 판 더 이후에는 다시 대기실
  await host.getByTestId('play-again').click();
  await expect(host.getByTestId('start-game')).toBeVisible();
  await expect(players['가나'].getByTestId('next-round-wait')).toBeVisible();
});

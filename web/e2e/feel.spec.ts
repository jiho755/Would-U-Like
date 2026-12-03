import { expect, test, type Page } from '@playwright/test';

const NAMES = ['가나', '다라', '마바'];

/** 소리/진동은 호출만 세고 실제로는 아무것도 안 하게 (headless 에서도 동일하게) */
const stubEffects = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __vib: number[][] };
    w.__vib = [];
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p: number[]) => { w.__vib.push(p); return true; } });
  });

test('소리 토글 저장, 공개 서스펜스(건너뛰기), 참여자 진동/음소거', async ({ context }) => {
  const host = await context.newPage();
  await stubEffects(host);
  await host.goto('/?mock=1#/');
  await host.getByTestId('create-room').click();
  const url = (await host.getByTestId('join-url').innerText()).trim();

  // 방장 헤더의 소리 알약: 기본 켜짐 → 끄면 저장
  const toggle = host.getByTestId('sfx-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await host.evaluate(() => localStorage.getItem('wul:sfx:muted'))).toBe('1');
  await toggle.click();
  expect(await host.evaluate(() => localStorage.getItem('wul:sfx:muted'))).toBe('0');

  const players: Record<string, Page> = {};
  for (const name of NAMES) {
    const p = await context.newPage();
    await stubEffects(p);
    await p.setViewportSize({ width: 390, height: 800 });
    await p.goto(url);
    await p.getByTestId('name-input').fill(name);
    await p.getByTestId('join-btn').click();
    await expect(p.getByText(`${name}님, 입장했어요`)).toBeVisible();
    players[name] = p;
  }
  await expect(players[NAMES[0]].getByTestId('sfx-toggle')).toBeVisible();
  await host.getByTestId('per-target-select').selectOption('1');
  await host.getByTestId('start-game').click();
  const target = (await host.getByTestId('intro-target').innerText()).replace('!', '').trim();
  // 주인공 알림 진동 [60,40,60]
  await expect(players[target].getByText('바로 나!')).toBeVisible();
  expect(await players[target].evaluate(() => (window as unknown as { __vib: number[][] }).__vib)).toContainEqual([60, 40, 60]);

  await host.getByTestId('show-question').click();
  for (const n of NAMES) await players[n].getByTestId('choice-A').click(); // 전원 A → 모두 맞힘
  await expect(host.getByTestId('all-submitted')).toBeVisible();

  // 공개: 뜸(흔들림) → 1.5초 안에 대상 카드가 뒤집힌다
  await host.bringToFront(); // 백그라운드 탭은 CSS 애니메이션이 멈춘다
  const t0 = Date.now();
  await host.getByTestId('reveal').click();
  await expect(host.locator('.ab.suspense')).toBeVisible();
  await expect(host.locator('.ab-item.picked')).toBeVisible({ timeout: 2500 });
  expect(Date.now() - t0).toBeLessThan(2500);
  await expect(host.getByTestId('wrong-list')).toHaveText('모두 맞혔어요!');
  await expect(host.locator('.ab.suspense')).toHaveCount(0);

  // 참여자: 정답 진동 [30,40,30]
  const other = NAMES.find((n) => n !== target)!;
  await expect(players[other].getByTestId('verdict')).toHaveText('맞았어요!');
  expect(await players[other].evaluate(() => (window as unknown as { __vib: number[][] }).__vib)).toContainEqual([30, 40, 30]);
});

test('음소거면 참여자 진동도 없다 / 두 번째 탭은 서스펜스를 건너뛴다', async ({ context }) => {
  const host = await context.newPage();
  await host.goto('/?mock=1#/');
  await host.getByTestId('create-room').click();
  const url = (await host.getByTestId('join-url').innerText()).trim();
  const players: Record<string, Page> = {};
  for (const name of NAMES) {
    const p = await context.newPage();
    await stubEffects(p);
    await p.setViewportSize({ width: 390, height: 800 });
    await p.goto(url);
    await p.getByTestId('name-input').fill(name);
    await p.getByTestId('join-btn').click();
    await expect(p.getByText(`${name}님, 입장했어요`)).toBeVisible();
    players[name] = p;
  }
  await players[NAMES[0]].getByTestId('sfx-toggle').click(); // 같은 localStorage → 전체 음소거
  await host.getByTestId('per-target-select').selectOption('1');
  await host.getByTestId('start-game').click();
  const target = (await host.getByTestId('intro-target').innerText()).replace('!', '').trim();
  await expect(players[target].getByText('바로 나!')).toBeVisible();
  await host.getByTestId('show-question').click();
  for (const n of NAMES) await players[n].getByTestId('choice-A').click();
  await expect(host.getByTestId('all-submitted')).toBeVisible();
  await host.bringToFront();
  await host.getByTestId('reveal').click();
  await host.locator('.ab').click({ force: true }); // 두 번째 탭: 건너뛰기
  await expect(host.locator('.ab-item.picked')).toBeVisible({ timeout: 1000 });
  const other = NAMES.find((n) => n !== target)!;
  await expect(players[other].getByTestId('verdict')).toHaveText('맞았어요!');
  for (const n of NAMES) expect(await players[n].evaluate(() => (window as unknown as { __vib: number[][] }).__vib)).toEqual([]);
});

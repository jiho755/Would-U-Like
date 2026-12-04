import { expect, test, type Page } from '@playwright/test';
import { setupRoom, targetOf } from './helpers';

const NAMES = ['가나', '다라', '마바']; // 가나 = 방을 만든 사람

/** 소리/진동은 호출만 세고 실제로는 아무것도 안 하게 (headless 에서도 동일하게) */
const stubEffects = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { __vib: number[][] };
    w.__vib = [];
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p: number[]) => { w.__vib.push(p); return true; } });
  });
const vibs = (p: Page) => p.evaluate(() => (window as unknown as { __vib: number[][] }).__vib);

test('소리 토글 저장, 공개 서스펜스(건너뛰기), 참여자 진동/음소거', async ({ context }) => {
  const { host, code, players } = await setupRoom(context, NAMES, { perTarget: 1, init: stubEffects });

  // 헤더의 소리 알약: 기본 켜짐 → 끄면 저장 (방 만든 사람 폰)
  const toggle = host.getByTestId('sfx-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await host.evaluate(() => localStorage.getItem('wul:sfx:muted'))).toBe('1');
  await toggle.click();
  expect(await host.evaluate(() => localStorage.getItem('wul:sfx:muted'))).toBe('0');
  await expect(players[NAMES[1]].getByTestId('sfx-toggle')).toBeVisible();

  await host.getByTestId('start-game').click();
  const target = await targetOf(host, code);
  // 주인공 알림 진동 [60,40,60]
  await expect(players[target].getByText('바로 나!')).toBeVisible();
  expect(await vibs(players[target])).toContainEqual([60, 40, 60]);

  await host.getByTestId('show-question').click();
  for (const n of NAMES) await players[n].getByTestId('choice-A').click(); // 전원 A → 모두 맞힘
  await expect(host.getByTestId('all-submitted')).toBeVisible();

  // 공개: 뜸(흔들림) → 1.5초 안에 대상 카드가 뒤집힌다 (방 만든 사람 폰)
  await host.bringToFront(); // 백그라운드 탭은 CSS 애니메이션이 멈춘다
  const t0 = Date.now();
  await host.getByTestId('reveal').click();
  await expect(host.locator('.ab.suspense')).toBeVisible();
  await expect(host.locator('.ab-item.picked')).toBeVisible({ timeout: 2500 });
  expect(Date.now() - t0).toBeLessThan(2500);
  await expect(host.getByTestId('wrong-list')).toHaveText('모두 맞혔어요!');
  await expect(host.locator('.ab.suspense')).toHaveCount(0);

  // 다른 폰에서도 짧은 뜸 뒤 같은 결과 (0.8초 + 여유)
  const guest = NAMES.find((n) => n !== NAMES[0] && n !== target)!;
  await expect(players[guest].locator('.ab-item.picked')).toBeVisible({ timeout: 2500 });
  await expect(players[guest].locator('.ab.suspense')).toHaveCount(0);

  // 참여자: 정답 진동 [30,40,30]
  const other = NAMES.find((n) => n !== target)!;
  await expect(players[other].getByTestId('verdict')).toHaveText('맞았어요!');
  expect(await vibs(players[other])).toContainEqual([30, 40, 30]);
});

test('음소거면 진동도 없다 / 두 번째 탭은 서스펜스를 건너뛴다', async ({ context }) => {
  const { host, code, players } = await setupRoom(context, NAMES, { perTarget: 1, init: stubEffects });
  await players[NAMES[1]].getByTestId('sfx-toggle').click(); // 같은 localStorage → 전체 음소거
  await host.getByTestId('start-game').click();
  const target = await targetOf(host, code);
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
  for (const n of NAMES) expect(await vibs(players[n])).toEqual([]);
});

test('모션 줄이기 설정이면 공개에 뜸 들이기가 없다', async ({ context }) => {
  const { host, code, players } = await setupRoom(context, NAMES.slice(0, 2), { perTarget: 1, init: (p) => p.emulateMedia({ reducedMotion: 'reduce' }) });
  await host.getByTestId('start-game').click();
  void (await targetOf(host, code));
  await host.getByTestId('show-question').click();
  for (const n of NAMES.slice(0, 2)) await players[n].getByTestId('choice-A').click();
  await expect(host.getByTestId('all-submitted')).toBeVisible();
  await host.getByTestId('reveal').click();
  await expect(host.locator('.ab-item.picked')).toBeVisible({ timeout: 800 });
  await expect(host.locator('.ab.suspense')).toHaveCount(0);
});

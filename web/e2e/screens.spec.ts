import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { api, createRoomAsHost, joinAs } from './helpers';

/**
 * 화면 점검용 스크린샷 (수동): SHOTS=1 npx playwright test e2e/screens.spec.ts
 * 폰 390×844 (방 만든 사람·참여자) 와 TV 1280×800 → design/screens/v2/
 */
const DIR = process.env.SHOT_DIR || path.resolve(process.cwd(), '../design/screens/v2');
const TV = { width: 1280, height: 800 };

test('screens', async ({ context }) => {
  test.skip(!process.env.SHOTS, 'manual screenshots only');
  test.setTimeout(180_000);
  mkdirSync(DIR, { recursive: true });
  const shot = async (p: Page, n: string, full = false) => { await p.waitForTimeout(900); await p.screenshot({ path: `${DIR}/${n}.png`, fullPage: full }); }; // 입장 애니메이션이 끝난 뒤 찍는다

  const { host, code, url } = await createRoomAsHost(context, '가나');
  const b = await joinAs(context, url, '다라');
  const c = await joinAs(context, url, '마바');
  await expect(host.getByTestId('player-list')).toContainText('마바');
  await host.getByTestId('per-target-select').selectOption('1');
  await shot(host, 'phone-01-creator-lobby', true);
  await shot(b, 'phone-01b-guest-lobby');

  // TV 화면 (같은 브라우저의 다른 탭, 열쇠 포함 주소)
  const room = await api<{ display_key: string }>(host, 'getRoom', code);
  const tv = await context.newPage();
  await tv.setViewportSize(TV);
  await tv.goto(`/?mock=1#/tv/${code}?k=${room.display_key}`);
  await expect(tv.getByTestId('room-code')).toBeVisible();
  await shot(tv, 'tv-01-lobby');
  await host.getByTestId('tv-btn').click();
  await expect(host.getByTestId('tv-qr')).toBeVisible();
  await shot(host, 'phone-01c-tv-sheet');
  await host.getByTestId('tv-close').click();

  await host.getByTestId('start-game').click();
  // 첫 주인공을 다라로: 방 만든 사람(가나)은 맞히는 쪽
  const ids = await Promise.all([host, b, c].map((p) => api<string>(p, 'getUserId')));
  await api(host, 'updateRoom', code, { target_order: [ids[1], ids[0], ids[2]] });
  await expect(b.getByText('바로 나!')).toBeVisible();
  await host.getByTestId('show-question').click();
  await expect(b.getByTestId('choice-A')).toBeVisible();
  await expect(tv.getByTestId('progress')).toBeVisible();
  await shot(host, 'phone-02-creator-choosing');
  await shot(c, 'phone-03-guesser-choosing');
  await shot(b, 'phone-04-target-choosing');
  await shot(tv, 'tv-02-choosing');
  await b.getByTestId('choice-A').click();
  await host.getByTestId('choice-A').click();
  await c.getByTestId('choice-B').click();
  await expect(host.getByTestId('all-submitted')).toBeVisible();
  await shot(host, 'phone-02b-creator-submitted');
  await host.getByTestId('reveal').click();
  await expect(c.getByTestId('wrong-list')).toBeVisible();
  await expect(tv.getByTestId('wrong-list')).toBeVisible();
  await host.waitForTimeout(1200);
  await shot(c, 'phone-05-reveal-guesser');
  await shot(host, 'phone-05b-reveal-creator');
  await shot(tv, 'tv-03-reveal');
  await host.getByTestId('to-talk').click();
  await expect(c.getByTestId('talk')).toBeVisible();
  await shot(c, 'phone-06-talk');
  await shot(host, 'phone-06b-talk-creator');
  await expect(tv.getByTestId('talk')).toBeVisible();
  await shot(tv, 'tv-03b-talk');

  // 남은 주인공 라운드를 빠르게 진행해 결과 화면까지
  const pages = [host, b, c];
  for (let i = 0; i < 2; i++) {
    await host.getByTestId('next').click();
    await host.getByTestId('show-question').click();
    for (const p of pages) await expect(p.getByTestId('choice-A')).toBeVisible();
    const room2 = await api<{ target_order: string[]; target_index: number }>(host, 'getRoom', code);
    const tid = room2.target_order[room2.target_index];
    for (const [k, p] of pages.entries()) await p.getByTestId(ids[k] === tid ? 'choice-A' : 'choice-B').click();
    await expect(host.getByTestId('all-submitted')).toBeVisible();
    await host.getByTestId('reveal').click();
    await host.getByTestId('to-talk').click();
    await expect(host.getByTestId('next')).toBeVisible();
  }
  await host.getByTestId('next').click();
  await expect(host.getByTestId('winner-card')).toBeVisible();
  await expect(tv.getByTestId('winner-card')).toBeVisible();
  await shot(host, 'phone-07-ended-creator', true);
  await shot(b, 'phone-07b-ended-guest', true);
  await shot(tv, 'tv-04-ended', true);
  // 진행 넘기기 시트
  await host.getByTestId('transfer-btn').click();
  await shot(host, 'phone-08-transfer-sheet');
});

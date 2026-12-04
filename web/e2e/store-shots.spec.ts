import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { api, createRoomAsHost, joinAs } from './helpers';

/**
 * 구글 플레이 스토어 스크린샷의 원본(앱 화면만) 캡처. 직접 돌리지 말고 `node scripts/make-store-shots.mjs` 로 실행한다.
 * STORE_SHOTS=1 일 때만 동작하고, 360×620 css × 3배 = 1080×1860 PNG 를 STORE_RAW_DIR 에 쓴다.
 */
const DIR = process.env.STORE_RAW_DIR || path.resolve(process.cwd(), '../.store-shots-raw');
const VIEW = { width: 360, height: 620 };

test.use({ deviceScaleFactor: 3 });

test('store shots', async ({ context }) => {
  test.skip(!process.env.STORE_SHOTS, 'run via scripts/make-store-shots.mjs');
  test.setTimeout(180_000);
  mkdirSync(DIR, { recursive: true });
  const fit = (p: Page) => p.setViewportSize(VIEW);
  const shot = async (p: Page, n: string) => { await p.waitForTimeout(1000); await p.screenshot({ path: `${DIR}/${n}.png` }); };

  const { host, code, url } = await createRoomAsHost(context, '지호');
  await fit(host);
  const b = await joinAs(context, url, '민서');
  const c = await joinAs(context, url, '하준');
  const d = await joinAs(context, url, '서연');
  await Promise.all([b, c, d].map(fit));
  await expect(host.getByTestId('player-list')).toContainText('서연');
  await host.getByTestId('per-target-select').selectOption('1');
  // 스크린샷에는 개발용 localhost 주소 대신 실제 공개 주소를 보여 준다 (표시 문구만 바꿈)
  await host.getByTestId('join-url').evaluate((el, c) => { el.textContent = `https://jiho755.github.io/nipickneapick_01/#/j/${c}`; }, code);
  await shot(host, '1-lobby');

  await host.getByTestId('start-game').click();
  const pages = [host, b, c, d];
  const ids = await Promise.all(pages.map((p) => api<string>(p, 'getUserId')));
  // 첫 주인공은 민서: 지호(방 만든 사람)는 맞히는 쪽
  await api(host, 'updateRoom', code, { target_order: [ids[1], ids[0], ids[2], ids[3]] });
  await expect(b.getByText('바로 나!')).toBeVisible();
  await host.getByTestId('show-question').click();
  await expect(b.getByTestId('choice-A')).toBeVisible();
  await shot(host, '2-choosing');
  await b.getByTestId('choice-A').click();
  await host.getByTestId('choice-A').click();
  await c.getByTestId('choice-B').click();
  await d.getByTestId('choice-B').click();
  await expect(host.getByTestId('all-submitted')).toBeVisible();
  await host.getByTestId('reveal').click();
  await expect(c.getByTestId('wrong-list')).toBeVisible();
  await c.waitForTimeout(1200);
  await shot(c, '3-reveal');
  await host.getByTestId('to-talk').click();

  // 남은 주인공을 빠르게 진행해 결과 화면까지 (마지막에 지호가 1등이 되도록 이전 라운드는 지호가 맞힌다)
  for (let i = 0; i < 3; i++) {
    await host.getByTestId('next').click();
    await host.getByTestId('show-question').click();
    for (const p of pages) await expect(p.getByTestId('choice-A')).toBeVisible();
    const room = await api<{ target_order: string[]; target_index: number }>(host, 'getRoom', code);
    const tid = room.target_order[room.target_index];
    for (const [k, p] of pages.entries()) await p.getByTestId(k === 0 || ids[k] === tid ? 'choice-A' : 'choice-B').click();
    await expect(host.getByTestId('all-submitted')).toBeVisible();
    await host.getByTestId('reveal').click();
    await host.getByTestId('to-talk').click();
  }
  await host.getByTestId('next').click();
  await expect(host.getByTestId('winner-card')).toBeVisible();
  await shot(host, '4-ended');

  // 가이드 화면
  const g = await context.newPage();
  await fit(g);
  await g.goto('/?mock=1#/guide');
  await expect(g.getByTestId('guide-section').first()).toBeVisible();
  await shot(g, '5-guide');
});

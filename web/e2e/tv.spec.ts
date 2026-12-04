import { expect, test } from '@playwright/test';
import { api, callApi, createRoomAsHost, joinAs, targetOf } from './helpers';

const CONTROLS = ['start-game', 'show-question', 'reveal', 'reveal-partial', 'to-talk', 'next', 'play-again', 'skip-target', 'close-room-btn', 'host-bar', 'transfer-btn', 'tv-btn', 'choice-A', 'choice-B'];

test('TV로 보기: 시트(QR·복사) → 열쇠 주소로 열면 로비/질문/공개/이야기/결과가 읽기 전용으로 보인다', async ({ context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { host, code, url } = await createRoomAsHost(context, '가나');
  const guest = await joinAs(context, url, '다라');
  await expect(host.getByTestId('player-list')).toContainText('다라');
  await host.getByTestId('per-target-select').selectOption('1');

  // 방 만든 사람 폰: "TV로 보기" 시트 = QR + 주소 + 복사/공유
  await expect(guest.getByTestId('tv-btn')).toHaveCount(0);
  await host.getByTestId('tv-btn').click();
  await expect(host.getByTestId('tv-sheet')).toBeVisible();
  await expect(host.getByTestId('tv-qr')).toBeVisible();
  const tvUrl = (await host.getByTestId('tv-url').innerText()).trim();
  expect(tvUrl).toMatch(new RegExp(`#/tv/${code}\\?k=[0-9a-f]{12,}$`));
  await host.getByTestId('tv-copy').click();
  await expect(host.getByTestId('tv-msg')).toContainText('복사했어요');
  expect(await host.evaluate(() => navigator.clipboard.readText())).toBe(tvUrl);
  await host.getByTestId('tv-close').click();
  await expect(host.getByTestId('tv-sheet')).toHaveCount(0);

  // 큰 화면: 새 탭 (방 멤버가 아니다)
  const tv = await context.newPage();
  await tv.setViewportSize({ width: 1280, height: 800 });
  await tv.goto(tvUrl);
  await expect(tv.getByTestId('tv-page')).toBeVisible();
  await expect(tv.getByTestId('room-code')).toHaveText(code);
  await expect(tv.getByTestId('qr')).toBeVisible();
  await expect(tv.getByTestId('player-list')).toContainText('가나');
  await expect(tv.getByTestId('player-list')).toContainText('다라');
  const tvUid = await api<string>(tv, 'getUserId');
  expect(((await api<{ id: string }[]>(tv, 'listPlayers', code))).some((p) => p.id === tvUid)).toBe(false); // 멤버가 아니라 읽지 못한다
  for (const id of CONTROLS) await expect(tv.getByTestId(id)).toHaveCount(0);

  // 새 참여자가 들어오면 TV 로비에도 나타난다
  const late = await joinAs(context, url, '마바');
  await expect(tv.getByTestId('player-list')).toContainText('마바');
  void late;

  await host.getByTestId('start-game').click();
  const target = await targetOf(host, code);
  await expect(tv.getByTestId('intro-target')).toHaveText(`${target}!`);
  await host.getByTestId('show-question').click();
  await expect(tv.locator('.ab')).toBeVisible();
  await expect(tv.getByTestId('progress')).toHaveText('제출 0/3');

  const pages: Record<string, typeof host> = { 가나: host, 다라: guest, 마바: late };
  await pages[target].getByTestId('choice-A').click();
  await expect(tv.getByTestId('progress')).toHaveText('제출 1/3');
  const others = ['가나', '다라', '마바'].filter((n) => n !== target);
  // 공개 전: TV 에는 누가 냈는지만 (선택지 없음)
  await expect(tv.locator('.ab-item.picked, [data-testid="wrong-list"], [data-testid="verdicts"]')).toHaveCount(0);
  const tvKey = tvUrl.split('?k=')[1];
  expect((await api<{ answers: unknown[]; submitted: string[] }>(tv, 'getBoard', code, tvKey)).answers).toEqual([]);
  await pages[others[0]].getByTestId('choice-A').click();
  await pages[others[1]].getByTestId('choice-B').click();
  await expect(tv.getByTestId('progress')).toHaveText('제출 3/3');
  await expect(tv.getByTestId('all-submitted')).toBeVisible();

  await host.getByTestId('reveal').click();
  await expect(tv.locator('.ab-item.picked')).toBeVisible({ timeout: 4000 });
  await expect(tv.getByTestId('correct-list')).toHaveText(others[0]);
  await expect(tv.getByTestId('wrong-list')).toHaveText(others[1]);
  await expect(tv.getByTestId(`score-${others[0]}`)).toContainText('1');
  for (const id of CONTROLS) await expect(tv.getByTestId(id)).toHaveCount(0);

  await host.getByTestId('to-talk').click();
  await expect(tv.getByTestId('talk')).toContainText(target);

  // 남은 두 주인공도 빠르게 돌려 결과 화면까지
  for (let i = 0; i < 2; i++) {
    await host.getByTestId('next').click();
    await host.getByTestId('show-question').click();
    for (const n of ['가나', '다라', '마바']) await expect(pages[n].getByTestId('choice-A')).toBeVisible();
    for (const n of ['가나', '다라', '마바']) await pages[n].getByTestId('choice-A').click();
    await expect(host.getByTestId('all-submitted')).toBeVisible();
    await host.getByTestId('reveal').click();
    await host.getByTestId('to-talk').click();
  }
  await host.getByTestId('next').click();
  await expect(tv.getByTestId('winner-card')).toBeVisible();
  await expect(tv.getByTestId('ranking')).toBeVisible();
  await expect(tv.getByTestId('highlights')).toBeVisible();
  for (const id of CONTROLS) await expect(tv.getByTestId(id)).toHaveCount(0);

  // 방이 닫히면 TV 도 알린다
  await host.getByTestId('close-room-btn').click();
  await host.getByTestId('close-confirm').click();
  await expect(tv.getByTestId('tv-closed')).toBeVisible({ timeout: 8000 });
});

test('TV 주소의 열쇠가 틀리면 오류 안내만 보이고 아무것도 읽지 않는다', async ({ context }) => {
  const { code } = await createRoomAsHost(context, '가나');
  const tv = await context.newPage();
  await tv.goto(`/?mock=1#/tv/${code}?k=wrongwrongwrong`);
  await expect(tv.getByTestId('tv-error')).toContainText('큰 화면을 열 수 없어요');
  await expect(tv.getByTestId('tv-page')).toHaveCount(0);
  await expect(tv.getByTestId('player-list')).toHaveCount(0);
  // 열쇠가 아예 없어도 마찬가지
  await tv.goto(`/?mock=1#/tv/${code}`);
  await expect(tv.getByTestId('tv-error')).toBeVisible();
  // 없는 방
  await tv.goto('/?mock=1#/tv/ZZZZ?k=abc');
  await expect(tv.getByTestId('tv-error')).toBeVisible();
  const r = await callApi(tv, 'getBoard', code, 'wrongwrongwrong');
  expect(r.ok && r.value).toBeNull();
});

import { expect, test, type Page } from '@playwright/test';
import { api, callApi, createRoomAsHost, setupRoom, SLOW } from './helpers';

const BILLING = '?mock=1&mockBilling=1';

async function openSheet(p: Page) {
  await p.getByTestId('pack-btn').click();
  await expect(p.getByTestId('pack-sheet')).toBeVisible();
}

/** 산 팩을 대기실에서 고른다 (구매 확인 → 결제) */
async function buyPack(p: Page, id: string) {
  await openSheet(p);
  await p.getByTestId(`pack-opt-${id}`).click();
  await p.getByTestId('pack-buy').click();
}

test('웹: 잠긴 팩을 누르면 앱 안내와 Play 스토어 버튼, 구매/복원 UI 는 없다', async ({ context }) => {
  const { host, code } = await createRoomAsHost(context, '가나');
  await expect(host.getByTestId('pack-btn')).toContainText('일상');
  await openSheet(host);
  await expect(host.getByTestId('pack-opt-daily')).toHaveAttribute('data-state', 'free');
  await expect(host.getByTestId('pack-opt-friends')).toHaveAttribute('data-state', 'locked');
  await expect(host.getByTestId('pack-opt-friends')).toContainText('₩1,000');
  await expect(host.getByTestId('pack-web-notice')).toHaveCount(0);
  await host.getByTestId('pack-opt-friends').click();
  await expect(host.getByTestId('pack-web-notice')).toContainText('니픽내픽 앱에서 방을 만들면');
  await expect(host.getByTestId('pack-play-link')).toHaveAttribute('href', /play\.google\.com\/store\/apps\/details\?id=com\.zihozium\.nipicknaepick/);
  await expect(host.getByTestId('pack-buy')).toHaveCount(0);
  await expect(host.getByTestId('pack-restore')).toHaveCount(0);
  await expect(host.getByTestId('pack-bundle')).toBeVisible();
  // 방은 그대로, 서버도 막는다
  expect((await api<{ pack_id: string }>(host, 'getRoom', code)).pack_id).toBe('daily');
  const r = await callApi(host, 'updateRoom', code, { pack_id: 'friends' });
  expect(!r.ok && r.code).toBe('pack_locked');
  await host.getByTestId('pack-close').click();
  await expect(host.getByTestId('pack-sheet')).toHaveCount(0);
  await expect(host.getByTestId('pack-btn')).toContainText('일상');
});

test('무료 팩은 웹에서도 고를 수 있다 (시트가 닫히고 그대로)', async ({ context }) => {
  const { host } = await createRoomAsHost(context, '가나');
  await openSheet(host);
  await host.getByTestId('pack-opt-daily').click();
  await expect(host.getByTestId('pack-sheet')).toHaveCount(0);
  await expect(host.getByTestId('pack-btn')).toContainText('일상');
});

test('mockBilling: 구매 → 팩이 열리고 방이 그 팩으로 바뀐다 → 참여자 폰/TV 에도 그 팩 질문이 나온다', async ({ context }) => {
  test.setTimeout(120_000);
  const { host, code, players } = await setupRoom(context, ['가나', '다라'], { qs: BILLING, perTarget: 1 });
  await openSheet(host);
  await expect(host.getByTestId('pack-restore')).toBeVisible();
  await host.getByTestId('pack-opt-friends').click();
  await expect(host.getByTestId('pack-buy')).toContainText('₩1,000');
  await host.getByTestId('pack-buy').click();
  await expect(host.getByTestId('pack-sheet')).toHaveCount(0, SLOW);
  await expect(host.getByTestId('pack-btn')).toContainText('친구');
  await expect(host.getByTestId('pack-msg')).toContainText('팩이 열렸어요');
  await expect.poll(async () => (await api<{ pack_id: string; unlocked_packs: string[] }>(host, 'getRoom', code)).unlocked_packs, SLOW).toEqual(['friends']);
  expect((await api<{ pack_id: string }>(host, 'getRoom', code)).pack_id).toBe('friends');
  // 다시 열면 산 팩(보유)으로 표시된다. 다른 팩은 아직 잠김
  await openSheet(host);
  await expect(host.getByTestId('pack-opt-friends')).toHaveAttribute('data-state', 'owned');
  await expect(host.getByTestId('pack-opt-work')).toHaveAttribute('data-state', 'locked');
  await host.getByTestId('pack-close').click();

  // TV (멤버가 아니라 display key 로 받는다)
  const room = await api<{ display_key: string }>(host, 'getRoom', code);
  const tv = await context.newPage();
  await tv.setViewportSize({ width: 1280, height: 800 });
  await tv.goto(`/?mock=1#/tv/${code}?k=${room.display_key}`);
  await expect(tv.getByTestId('tv-page')).toBeVisible();

  await host.getByTestId('start-game').click();
  await expect(host.getByTestId('show-question')).toBeVisible();
  await host.getByTestId('show-question').click();
  // 산 적 없는 참여자 폰에도, TV 에도 친구 팩 질문
  await expect(host.getByTestId('choice-A')).toContainText(/friends \d{3} 에이/, SLOW);
  await expect(players['다라'].getByTestId('choice-A')).toContainText(/friends \d{3} 에이/, SLOW);
  await expect(tv.locator('.ab').first()).toContainText(/friends \d{3} 에이/, SLOW);
});

test('mockBilling: 전체 팩 묶음을 사면 모든 팩이 보유로 바뀌고 묶음 행이 사라진다', async ({ context }) => {
  const { host } = await createRoomAsHost(context, '가나', BILLING);
  await openSheet(host);
  await host.getByTestId('pack-bundle').click();
  await expect(host.getByTestId('pack-buy')).toContainText('₩3,900');
  await host.getByTestId('pack-buy').click();
  await expect(host.getByTestId('pack-msg')).toContainText('전체 팩이 열렸어요', SLOW);
  for (const id of ['friends', 'work', 'family', 'church', 'couple']) await expect(host.getByTestId(`pack-opt-${id}`)).toHaveAttribute('data-state', 'owned');
  await expect(host.getByTestId('pack-bundle')).toHaveCount(0);
  await host.getByTestId('pack-opt-couple').click();
  await expect(host.getByTestId('pack-btn')).toContainText('연인');
});

test('mockDiscount: 묶음 행과 구매 확인에 정가가 취소선으로 같이 보인다', async ({ context }) => {
  const { host } = await createRoomAsHost(context, '가나', `${BILLING}&mockDiscount=1`);
  await openSheet(host);
  await expect(host.getByTestId('pack-bundle')).toContainText('₩3,900');
  await expect(host.getByTestId('pack-bundle-full')).toHaveText('₩5,000');
  await expect(host.getByTestId('pack-bundle-full')).toHaveCSS('text-decoration-line', 'line-through');
  await expect(host.getByTestId('pack-opt-friends').locator('s')).toHaveCount(0);
  await host.getByTestId('pack-bundle').click();
  await expect(host.getByTestId('pack-buy')).toContainText('₩3,900에 구매');
  await expect(host.getByTestId('pack-buy-full')).toHaveText('₩5,000');
});

test('결제 대기/취소/서버 설정 전 안내, 복원할 내역 없음', async ({ context }) => {
  const pending = await createRoomAsHost(context, '가나', `${BILLING}&mockBillingMode=pending`);
  await buyPack(pending.host, 'work');
  await expect(pending.host.getByTestId('pack-msg')).toContainText('승인 대기', SLOW);
  await expect(pending.host.getByTestId('pack-opt-work')).toHaveAttribute('data-state', 'locked');
  await pending.host.getByTestId('pack-restore').click();
  await expect(pending.host.getByTestId('pack-msg')).toBeVisible();

  const cancel = await createRoomAsHost(context, '가나', `${BILLING}&mockBillingMode=cancel`);
  await buyPack(cancel.host, 'work');
  await expect(cancel.host.getByTestId('pack-msg')).toContainText('취소', SLOW);
  await expect(cancel.host.getByTestId('pack-buy')).toBeEnabled(); // 확인 화면에 머문다

  const unconf = await createRoomAsHost(context, '가나', `${BILLING}&mockBillingMode=unconfigured`);
  await buyPack(unconf.host, 'work');
  await expect(unconf.host.getByTestId('pack-msg')).toContainText('결제 준비 중이에요', SLOW);

  const none = await createRoomAsHost(context, '가나', BILLING);
  await openSheet(none.host);
  await none.host.getByTestId('pack-restore').click();
  await expect(none.host.getByTestId('pack-msg')).toContainText('복원할 구매 내역이 없어요', SLOW);
});

test('방장 넘김 뒤에도 열린 팩이 유지된다 (새 방장은 구매가 없어도 쓴다)', async ({ context }) => {
  test.setTimeout(120_000);
  const { host, code, players } = await setupRoom(context, ['가나', '다라'], { qs: BILLING, perTarget: 1 });
  await buyPack(host, 'family');
  await expect(host.getByTestId('pack-btn')).toContainText('가족', SLOW);
  await expect.poll(async () => (await api<{ unlocked_packs: string[] }>(host, 'getRoom', code)).unlocked_packs, SLOW).toEqual(['family']);

  await host.getByTestId('transfer-btn').click();
  await host.getByTestId('transfer-다라').click();
  const next = players['다라'];
  await expect(next.getByTestId('host-bar')).toBeVisible(SLOW);
  await expect(next.getByTestId('pack-btn')).toContainText('가족');
  await openSheet(next);
  await expect(next.getByTestId('pack-opt-family')).toHaveAttribute('data-state', 'opened');
  await expect(next.getByTestId('pack-opt-work')).toHaveAttribute('data-state', 'locked');
  // 새 방장도 열린 팩 ↔ 무료 팩을 오갈 수 있다
  await next.getByTestId('pack-opt-daily').click();
  await expect(next.getByTestId('pack-btn')).toContainText('일상');
  await openSheet(next);
  await next.getByTestId('pack-opt-family').click();
  await expect(next.getByTestId('pack-btn')).toContainText('가족');
  await expect.poll(async () => (await api<{ pack_id: string }>(next, 'getRoom', code)).pack_id, SLOW).toBe('family');

  // 새 방장이 시작하면 가족 팩 질문이 나온다
  await next.getByTestId('start-game').click();
  await next.getByTestId('show-question').click();
  await expect(next.getByTestId('choice-A')).toContainText(/family \d{3} 에이/, SLOW);
  await expect(host.getByTestId('choice-A')).toContainText(/family \d{3} 에이/, SLOW);
});

test('방이 pack_locked 로 거절하면 이전 팩으로 되돌리고 안내한다', async ({ context }) => {
  const { host, code } = await createRoomAsHost(context, '가나', BILLING);
  await openSheet(host);
  await host.getByTestId('pack-bundle').click();
  await host.getByTestId('pack-buy').click();
  await expect(host.getByTestId('pack-opt-work')).toHaveAttribute('data-state', 'owned', SLOW);
  // 서버의 구매 기록이 사라졌다 (다른 계정으로 바뀌는 등): 화면은 아직 보유로 알고 있다
  await host.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.includes(':purchase:')) localStorage.removeItem(k);
  });
  await host.getByTestId('pack-opt-work').click();
  await expect(host.getByRole('alert')).toContainText('잠겨 있어요', SLOW);
  await expect(host.getByTestId('pack-btn')).toContainText('일상', SLOW);
  expect((await api<{ pack_id: string }>(host, 'getRoom', code)).pack_id).toBe('daily');
});

test('English: 팩 시트 문구가 영어', async ({ context }) => {
  const host = await context.newPage();
  await host.setViewportSize({ width: 390, height: 844 });
  await host.addInitScript(() => localStorage.setItem('wul:lang', 'en'));
  await host.goto('/?mock=1#/');
  await host.getByTestId('create-room').click();
  await host.getByTestId('name-input').fill('Mina');
  await host.getByTestId('join-btn').click();
  await expect(host.getByTestId('pack-btn')).toContainText('Everyday');
  await openSheet(host);
  await expect(host.getByTestId('pack-opt-daily')).toContainText('Free');
  await host.getByTestId('pack-opt-church').click();
  await expect(host.getByTestId('pack-web-notice')).toContainText('Paid packs work in rooms created in the Nipick Naepick app');
});

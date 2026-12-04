import { expect, test } from '@playwright/test';
import { api, callApi, createRoomAsHost, joinAs, setupRoom, SLOW, uidOf } from './helpers';

// 방장이 비운 지 2.5초면 진행을 맡을 수 있게 줄인다 (실서비스는 45초, mock 에서만 ?away= 가 먹는다)
const QS = '?mock=1&away=2500';

test('방장 폰이 사라지면 일정 시간 뒤 다른 참여자에게 "진행 맡기"가 뜨고, 맡으면 그 폰에서 이어서 진행한다', async ({ context }) => {
  test.setTimeout(120_000);
  const { host, code, url, players } = await setupRoom(context, ['가나', '다라', '마바'], { qs: QS, perTarget: 1 });
  await host.getByTestId('start-game').click();
  await expect(players['다라'].getByTestId('intro-heading')).toBeVisible();
  // 방장이 접속 중일 때는 버튼이 없다
  await expect(players['다라'].getByTestId('host-away')).toHaveCount(0);
  await expect(players['다라'].getByTestId('host-bar')).toHaveCount(0);

  const hostUid = await uidOf(host);
  await host.close(); // 방장 폰이 꺼졌다
  // 방금까지 신호가 있었으니 서버는 아직 거절한다
  const early = await callApi(players['다라'], 'takeOverHost', code);
  expect(early.ok).toBe(false);
  expect(!early.ok && early.code).toBe('conflict');

  // 일정 시간(2.5초) 뒤 모든 참여자 폰에 "진행 맡기"
  await expect(players['다라'].getByTestId('host-away')).toContainText('방장이 자리를 비웠어요', SLOW);
  await expect(players['마바'].getByTestId('take-over')).toBeVisible(SLOW);
  await expect(players['다라'].getByTestId('take-over')).toHaveText('진행 맡기');

  await players['다라'].getByTestId('take-over').click();
  await expect(players['다라'].getByTestId('host-bar')).toBeVisible();
  await expect(players['다라'].getByTestId('host-away')).toHaveCount(0);
  await expect(players['마바'].getByTestId('host-away')).toHaveCount(0, SLOW);
  await expect(players['마바'].getByTestId('host-bar')).toHaveCount(0);
  expect((await api<{ host_id: string }>(players['마바'], 'getRoom', code)).host_id).toBe(await uidOf(players['다라']));

  // 새 방장이 이어서 진행: 주인공을 다라로 (나간 사람을 기다리지 않는다)
  const ids = [await uidOf(players['다라']), await uidOf(players['마바']), hostUid];
  await api(players['다라'], 'updateRoom', code, { target_order: ids });
  await expect(players['다라'].getByTestId('show-question')).toBeVisible();
  await players['다라'].getByTestId('show-question').click();
  await expect(players['마바'].getByTestId('choice-A')).toBeVisible();
  await players['다라'].getByTestId('choice-A').click();
  await players['마바'].getByTestId('choice-B').click();
  await expect(players['다라'].getByTestId('all-submitted')).toBeVisible(SLOW); // 방장이 나가 있어 둘만 기다린다
  await players['다라'].getByTestId('reveal').click();
  await expect(players['마바'].getByTestId('wrong-list')).toHaveText('마바');
  await expect(players['마바'].getByTestId('verdict')).toHaveText('틀렸어요');

  // 옛 방장이 돌아오면 진행 바 없이 참여자로 이어진다
  const back = await joinAs(context, url.replace('?mock=1', QS), '가나', hostUid);
  await expect(back.getByTestId('player-page')).toBeVisible();
  await expect(back.getByTestId('host-bar')).toHaveCount(0);
  await expect(back.getByTestId('host-away')).toHaveCount(0);
  expect((await callApi(back, 'updateRoom', code, { status: 'ended' })).ok).toBe(false);
});

test('대기실에서 진행 넘기기: 받은 사람 폰에 진행 바가 생기고 보낸 사람은 참여자가 된다', async ({ context }) => {
  const { host, code, players } = await setupRoom(context, ['가나', '다라'], { qs: QS });
  await expect(host.getByTestId('transfer-btn')).toBeVisible();
  await host.getByTestId('transfer-btn').click();
  await expect(host.getByTestId('transfer-modal')).toBeVisible();
  await expect(host.getByTestId('transfer-가나')).toHaveCount(0); // 나 자신은 목록에 없다
  await host.getByTestId('transfer-cancel').click();
  await expect(host.getByTestId('transfer-modal')).toHaveCount(0);
  await expect(host.getByTestId('host-bar')).toBeVisible();

  await host.getByTestId('transfer-btn').click();
  await host.getByTestId('transfer-다라').click();
  await expect(host.getByTestId('host-bar')).toHaveCount(0);
  await expect(host.getByTestId('start-game')).toHaveCount(0);
  await expect(players['다라'].getByTestId('host-bar')).toBeVisible();
  await expect(players['다라'].getByTestId('host-mark-다라')).toBeVisible();
  await expect(players['다라'].getByTestId('start-game')).toBeEnabled();
  // 보낸 사람 폰은 이제 일반 참여자 화면, 서버도 옛 방장의 변경을 막는다
  await expect(host.getByTestId('invite-btn')).toBeVisible();
  expect((await callApi(host, 'updateRoom', code, { level: 3 })).ok).toBe(false);
  expect((await callApi(players['다라'], 'updateRoom', code, { level: 3 })).ok).toBe(true);

  // 새 방장이 시작하면 모두 같이 진행된다
  await players['다라'].getByTestId('start-game').click();
  await expect(host.getByTestId('intro-heading')).toBeVisible();
  await expect(players['다라'].getByTestId('show-question')).toBeVisible();
});

test('참여자가 나 혼자뿐이면 진행 넘기기 버튼이 없다', async ({ context }) => {
  const { host } = await createRoomAsHost(context, '가나', QS);
  await expect(host.getByTestId('transfer-btn')).toHaveCount(0);
});

import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { api, createRoomAsHost, joinAs, SLOW, uidOf } from './helpers';

const NAMES = ['가나', '다라', '마바']; // 가나 = 방을 만든 사람

test('(a) 대기실: 탭을 닫으면 "나감", 다시 들어오면 사라지고, ✕로 내보내면 목록에서 빠진다', async ({ context }) => {
  test.setTimeout(90_000);
  const { host, url } = await createRoomAsHost(context, '방장');
  const a = await joinAs(context, url, '가나');
  const b = await joinAs(context, url, '다라');
  await expect(host.getByTestId('player-list')).toContainText('다라');
  await expect(host.getByTestId('gone-다라')).toHaveCount(0);
  // 참여자 폰에서도 서로의 접속 상태가 보인다
  await expect(a.getByTestId('player-list')).toContainText('다라');

  const bUid = await uidOf(b);
  await b.close();
  await expect(host.getByTestId('gone-다라')).toHaveText('나감', SLOW);
  await expect(a.getByTestId('gone-다라')).toHaveText('나감', SLOW);
  await expect(host.getByTestId('gone-가나')).toHaveCount(0);

  // 다시 들어오면 자동으로 사라진다
  const b2 = await joinAs(context, url, '다라', bUid);
  await expect(host.getByTestId('gone-다라')).toHaveCount(0, SLOW);
  await expect(b2.getByText('다라님, 입장했어요')).toBeVisible();
  await b2.close();
  await expect(host.getByTestId('gone-다라')).toBeVisible(SLOW);

  // 방장 본인 칩에는 ✕ 가 없고, ✕ → 앱 안 모달 → 취소하면 그대로
  await expect(host.getByTestId('kick-방장')).toHaveCount(0);
  await host.getByTestId('kick-다라').click();
  await expect(host.getByTestId('kick-modal')).toContainText('다라');
  await host.getByTestId('kick-cancel').click();
  await expect(host.getByTestId('kick-modal')).toHaveCount(0);
  await expect(host.getByTestId('player-다라')).toBeVisible();
  // 내보내기
  await host.getByTestId('kick-다라').click();
  await host.getByTestId('kick-confirm').click();
  await expect(host.getByTestId('player-다라')).toHaveCount(0);
  await expect(host.getByTestId('player-가나')).toBeVisible();
  // 참여자 폰에는 내보내기 버튼이 없다
  await expect(a.getByTestId('kick-방장')).toHaveCount(0);
});

test('(a2) 내보내진 참여자는 안내를 보고 다시 입장할 수 있고, 대기실 나가기는 내 기록을 지운다', async ({ context }) => {
  const { host, url } = await createRoomAsHost(context, '방장');
  const a = await joinAs(context, url, '가나');
  const c = await joinAs(context, url, '마바');
  await expect(host.getByTestId('player-마바')).toBeVisible();

  await host.getByTestId('kick-마바').click();
  await host.getByTestId('kick-confirm').click();
  await expect(host.getByTestId('player-마바')).toHaveCount(0);
  await expect(c.getByTestId('kicked')).toContainText('방장이 내보냈어요');
  await c.getByTestId('name-input').fill('마바');
  await c.getByTestId('join-btn').click();
  await expect(c.getByText('마바님, 입장했어요')).toBeVisible();
  await expect(host.getByTestId('player-마바')).toBeVisible();

  // 대기실에서 나가기: 확인 없이 홈, 방장 목록에서도 사라진다
  await a.getByTestId('leave-btn').click();
  await expect(a.getByTestId('code-input')).toBeVisible();
  await expect(host.getByTestId('player-가나')).toHaveCount(0);
});

/** 방 만든 사람(가나) + 참여자 2명 → 선택 중 직전(주인공 소개)까지. 첫 주인공을 first 로 정해 둔다 */
async function startRound(context: BrowserContext, first: string) {
  const { host, code, url } = await createRoomAsHost(context, NAMES[0]);
  const pages: Record<string, Page> = { [NAMES[0]]: host };
  for (const n of NAMES.slice(1)) pages[n] = await joinAs(context, url, n);
  await expect(host.getByTestId('player-마바')).toBeVisible();
  await host.getByTestId('start-game').click();
  const ids = Object.fromEntries(await Promise.all(NAMES.map(async (n) => [n, await uidOf(pages[n])] as const)));
  const order = [first, ...NAMES.filter((n) => n !== first)].map((n) => ids[n]);
  await api(host, 'updateRoom', code, { target_order: order });
  await expect(host.getByTestId('show-question')).toBeVisible();
  await expect(pages[first].getByTestId('intro-heading')).toHaveText('바로 나!');
  return { host, code, url, pages, ids };
}

test('(b) 선택 중 예측자가 나가면, 나머지가 제출하는 즉시 공개할 수 있다', async ({ context }) => {
  test.setTimeout(90_000);
  const { host, pages } = await startRound(context, '가나'); // 방 만든 사람이 주인공
  await host.getByTestId('show-question').click();
  await expect(pages['다라'].getByTestId('choice-A')).toBeVisible();

  await host.getByTestId('choice-A').click();
  await pages['다라'].getByTestId('choice-A').click();
  await expect(host.getByTestId('progress')).toHaveText('제출 2/3');
  await expect(host.getByTestId('all-submitted')).toHaveCount(0);

  await pages['마바'].close();
  await expect(host.getByTestId('gone-마바')).toHaveCount(0); // 대기실 칩이 아니라 진행 바 문구
  await expect(host.getByTestId('gone-list')).toContainText('마바', SLOW);
  // 60초를 기다리지 않고 바로 공개 가능
  await expect(host.getByTestId('all-submitted')).toBeVisible();
  await expect(host.getByTestId('progress')).toHaveText('제출 2/2');
  await host.getByTestId('reveal').click();
  await expect(host.getByTestId('correct-list')).toHaveText('다라');
  await expect(host.getByTestId('score-다라')).toContainText('1');
  await expect(host.getByTestId('score-마바')).toContainText('0'); // 안 낸 사람 0점
});

test('(c) 대상자가 나가면 건너뛰기 버튼이 뜨고, 다시 들어오면 사라지며, 건너뛰면 다음 대상자 소개', async ({ context }) => {
  test.setTimeout(90_000);
  const { host, url, pages } = await startRound(context, '다라'); // 참여자가 주인공
  const target = '다라';
  await expect(host.getByTestId('target-gone')).toHaveCount(0);

  const uid = await uidOf(pages[target]);
  await pages[target].close();
  await expect(host.getByTestId('target-gone')).toContainText(`${target}님이 나갔어요`, SLOW);
  // 참여자 폰에는 건너뛰기가 없다
  await expect(pages['마바'].getByTestId('target-gone')).toHaveCount(0);

  // 다시 들어오면 버튼 대신 정상 진행
  await joinAs(context, url, target, uid);
  await expect(host.getByTestId('target-gone')).toHaveCount(0, SLOW);
  await expect(host.getByTestId('show-question')).toBeVisible();

  // 다시 나가면 건너뛰기
  const pagesNow = context.pages().filter((p) => p !== host && !p.isClosed());
  for (const p of pagesNow) {
    if ((await uidOf(p)) === uid) await p.close();
  }
  await expect(host.getByTestId('skip-target')).toBeVisible(SLOW);
  await host.getByTestId('skip-target').click();
  await expect(host.getByTestId('head-progress')).toContainText('주인공 2/3'); // 진행 중이 아니라 intro 라도 표시된다
  await expect(host.getByTestId('intro-heading')).toBeVisible();
  await expect(host.getByTestId('intro-heading')).not.toHaveText(target);
});

test('(d) 새로고침 버튼: 읽는 동안 비활성, 바로 다시 읽고 구독도 다시 붙인다', async ({ context }) => {
  const { host, code } = await createRoomAsHost(context, '가나');
  await expect(host.getByTestId('refresh-btn')).toBeEnabled();

  // 계측: getRoom 호출 수, subscribe 호출 수, 읽기를 느리게
  await host.evaluate(() => {
    const api = (window as unknown as { __wul: { api: Record<string, (...x: unknown[]) => unknown> } }).__wul.api;
    const w = window as unknown as { __calls: { getRoom: number; subscribe: number } };
    w.__calls = { getRoom: 0, subscribe: 0 };
    const getRoom = api.getRoom.bind(api);
    api.getRoom = async (...x: unknown[]) => {
      w.__calls.getRoom++;
      await new Promise((r) => setTimeout(r, 700));
      return getRoom(...x);
    };
    const subscribe = api.subscribe.bind(api);
    api.subscribe = (...x: unknown[]) => {
      w.__calls.subscribe++;
      return subscribe(...x);
    };
  });
  // 이벤트 없이 저장소만 바꿔 둔다 (같은 탭의 직접 쓰기는 알림이 안 간다) → 새로고침으로만 반영
  await host.evaluate((c) => {
    const k = `wul:mock:v2:room:${c}`;
    const room = JSON.parse(localStorage.getItem(k)!);
    room.per_target = 5;
    localStorage.setItem(k, JSON.stringify(room));
  }, code);

  const before = await host.evaluate(() => (window as unknown as { __calls: { getRoom: number } }).__calls.getRoom);
  await host.getByTestId('refresh-btn').click();
  await expect(host.getByTestId('refresh-btn')).toBeDisabled();
  await expect(host.getByTestId('refresh-btn')).toBeEnabled();
  await expect(host.getByTestId('per-target-select')).toHaveValue('5');
  const calls = await host.evaluate(() => (window as unknown as { __calls: { getRoom: number; subscribe: number } }).__calls);
  expect(calls.getRoom).toBeGreaterThan(before);
  expect(calls.subscribe).toBe(1); // 구독을 다시 붙였다
});

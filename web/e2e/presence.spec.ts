import { expect, test, type BrowserContext, type Page } from '@playwright/test';

type Api = Record<string, (...x: unknown[]) => Promise<unknown>>;
const callApi = (page: Page, method: string, ...args: unknown[]) =>
  page.evaluate(
    async ([m, a]) => {
      const api = (window as unknown as { __wul: { api: Api } }).__wul.api;
      return api[m as string](...(a as unknown[]));
    },
    [method, args] as const,
  );

async function createRoom(context: BrowserContext) {
  const host = await context.newPage();
  await host.goto('/?mock=1#/');
  await host.getByTestId('create-room').click();
  const code = (await host.getByTestId('room-code').innerText()).trim();
  const url = (await host.getByTestId('join-url').innerText()).trim();
  return { host, code, url };
}

async function joinAs(context: BrowserContext, url: string, name: string, uid?: string) {
  const p = await context.newPage();
  // 같은 사람이 탭을 다시 여는 상황: sessionStorage 의 uid 를 되살린다
  if (uid) await p.addInitScript((id) => sessionStorage.setItem('wul:mock:uid', id), uid);
  await p.goto(url);
  if (!uid) {
    await p.getByTestId('name-input').fill(name);
    await p.getByTestId('join-btn').click();
  }
  if (!uid) await expect(p.getByText(`${name}님, 입장했어요`)).toBeVisible();
  return p;
}

const uidOf = async (p: Page) => (await callApi(p, 'getUserId')) as string;
const SLOW = { timeout: 15_000 };

test('(a) 대기실: 탭을 닫으면 "나감", 다시 들어오면 사라지고, ✕로 내보내면 목록에서 빠진다', async ({ context }) => {
  test.setTimeout(90_000);
  const { host, url } = await createRoom(context);
  const a = await joinAs(context, url, '가나');
  const b = await joinAs(context, url, '다라');
  await expect(host.getByTestId('player-list')).toContainText('다라');
  await expect(host.getByTestId('gone-다라')).toHaveCount(0);

  const bUid = await uidOf(b);
  await b.close();
  await expect(host.getByTestId('gone-다라')).toHaveText('나감', SLOW);
  await expect(host.getByTestId('gone-가나')).toHaveCount(0);

  // 다시 들어오면 자동으로 사라진다
  const b2 = await joinAs(context, url, '다라', bUid);
  await expect(host.getByTestId('gone-다라')).toHaveCount(0, SLOW);
  await expect(b2.getByText('다라님, 입장했어요')).toBeVisible();
  await b2.close();
  await expect(host.getByTestId('gone-다라')).toBeVisible(SLOW);

  // ✕ → 앱 안 모달 → 취소하면 그대로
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
  void a;
});

test('(a2) 내보내진 참여자는 안내를 보고 다시 입장할 수 있고, 대기실 나가기는 내 기록을 지운다', async ({ context }) => {
  const { host, url } = await createRoom(context);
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

/** 방장 + 3명 → 선택 중까지. 대상자 이름과 예측자 페이지를 돌려준다 */
async function startRound(context: BrowserContext) {
  const { host, url } = await createRoom(context);
  const names = ['가나', '다라', '마바'];
  const pages: Record<string, Page> = {};
  for (const n of names) pages[n] = await joinAs(context, url, n);
  await expect(host.getByTestId('player-마바')).toBeVisible();
  await host.getByTestId('start-game').click();
  await expect(host.getByTestId('intro-target')).toBeVisible();
  const target = (await host.getByTestId('intro-target').innerText()).replace('!', '').trim();
  return { host, url, names, pages, target };
}

test('(b) 선택 중 예측자가 나가면, 나머지가 제출하는 즉시 공개할 수 있다', async ({ context }) => {
  test.setTimeout(90_000);
  const { host, names, pages, target } = await startRound(context);
  const [p1, p2] = names.filter((n) => n !== target);
  await host.getByTestId('show-question').click();
  await expect(pages[p1].getByTestId('choice-A')).toBeVisible();

  await pages[target].getByTestId('choice-A').click();
  await pages[p1].getByTestId('choice-A').click();
  await expect(host.getByTestId('progress')).toHaveText('제출 2/3');
  await expect(host.getByTestId('all-submitted')).toHaveCount(0);

  await pages[p2].close();
  await expect(host.getByTestId(`gone-${p2}`)).toBeVisible(SLOW);
  // 60초를 기다리지 않고 바로 공개 가능
  await expect(host.getByTestId('all-submitted')).toBeVisible();
  await expect(host.getByTestId('progress')).toHaveText('제출 2/2');
  await expect(host.getByTestId('gone-list')).toContainText(p2);
  await host.getByTestId('reveal').click();
  await expect(host.getByTestId('correct-list')).toHaveText(p1);
  await expect(host.getByTestId(`score-${p1}`)).toContainText('1');
  await expect(host.getByTestId(`score-${p2}`)).toContainText('0'); // 안 낸 사람 0점
});

test('(c) 대상자가 나가면 건너뛰기 버튼이 뜨고, 다시 들어오면 사라지며, 건너뛰면 다음 대상자 소개', async ({ context }) => {
  test.setTimeout(90_000);
  const { host, url, pages, target } = await startRound(context);
  await expect(host.getByTestId('target-gone')).toHaveCount(0);

  const uid = await uidOf(pages[target]);
  await pages[target].close();
  await expect(host.getByTestId('target-gone')).toContainText(`${target}님이 나갔어요`, SLOW);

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
  await expect(host.locator('.host-head')).toContainText('2/3번째 주인공');
  await expect(host.getByTestId('intro-target')).toBeVisible();
  expect((await host.getByTestId('intro-target').innerText()).replace('!', '').trim()).not.toBe(target);
});

test('(d) 새로고침 버튼: 읽는 동안 비활성, 바로 다시 읽고 구독도 다시 붙인다', async ({ context }) => {
  const { host, code } = await createRoom(context);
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

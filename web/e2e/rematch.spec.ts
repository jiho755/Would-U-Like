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

const NAMES = ['가나', '다라'];

async function setup(context: BrowserContext) {
  const host = await context.newPage();
  await host.goto('/?mock=1#/');
  await host.getByTestId('create-room').click();
  const code = (await host.getByTestId('room-code').innerText()).trim();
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
  return { host, code, players };
}

/** 한 판 끝까지: 대상자 2명 × 질문 1개. 모두 A 를 골라 예측자가 +1. 나온 질문 텍스트를 돌려준다. */
async function playGame(host: Page, players: Record<string, Page>) {
  await host.getByTestId('start-game').click();
  const seen: string[] = [];
  for (let t = 0; t < 2; t++) {
    await expect(host.getByTestId('intro-target')).toBeVisible();
    await host.getByTestId('show-question').click();
    await expect(host.locator('.ab')).toBeVisible();
    seen.push(await host.locator('.ab').innerText());
    for (const name of NAMES) await players[name].getByTestId('choice-A').click();
    await expect(host.getByTestId('all-submitted')).toBeVisible();
    await host.getByTestId('reveal').click();
    await host.getByTestId('to-talk').click();
    await host.getByTestId('next').click();
  }
  await expect(host.getByTestId('ranking')).toBeVisible();
  return seen;
}

test('(a) 한 판 더: 재입장 없이 같은 닉네임으로 대기실, 점수 0부터, 같은 질문은 다시 안 나온다', async ({ context }) => {
  test.setTimeout(90_000);
  const { host, code, players } = await setup(context);
  const first = await playGame(host, players);

  // 종료 화면: 방장은 순위 + 버튼, 참여자는 순위 + 안내
  await expect(host.getByTestId('ranking')).toContainText('1점');
  for (const name of NAMES) {
    await expect(players[name].getByTestId('my-score')).toHaveText('1');
    await expect(players[name].getByTestId('ranking')).toContainText(name);
    await expect(players[name].getByTestId('wait-again')).toContainText('한 판 더');
  }

  await host.getByTestId('play-again').click();

  // 참여자: 새로 입장하지 않았는데 대기실 (같은 닉네임, 이름 입력창 없음)
  for (const name of NAMES) {
    await expect(players[name].getByTestId('next-round-wait')).toHaveText('다음 판을 기다리는 중', { timeout: 1500 });
    await expect(players[name].getByText(`${name}님`)).toBeVisible();
    await expect(players[name].getByTestId('name-input')).toHaveCount(0);
  }
  // 방장: 대기실, 멤버 그대로, 점수·답·진행 위치 초기화
  await expect(host.getByTestId('start-game')).toBeEnabled();
  for (const name of NAMES) await expect(host.getByTestId('player-list')).toContainText(name);
  const ps = (await callApi(host, 'listPlayers', code)) as { score: number }[];
  expect(ps).toHaveLength(2);
  expect(ps.map((p) => p.score)).toEqual([0, 0]);
  expect(await callApi(host, 'listAllAnswers', code)).toEqual([]);
  const room = (await callApi(host, 'getRoom', code)) as Record<string, unknown>;
  expect(room).toMatchObject({ status: 'lobby', target_order: [], target_index: 0, q_index: 0, question_id: null });
  // 대기실에서 설정은 그대로 바꿀 수 있다
  await host.getByTestId('per-target-select').selectOption('1');

  // 두 번째 판: 첫 판 질문과 겹치지 않고, 점수는 0부터 (1점이 아니라 첫 공개 후 1점)
  await host.getByTestId('start-game').click();
  await host.getByTestId('show-question').click();
  await expect(host.locator('.ab')).toBeVisible();
  const second = await host.locator('.ab').innerText();
  expect(first).not.toContain(second);
  for (const name of NAMES) await players[name].getByTestId('choice-A').click();
  await host.getByTestId('reveal').click();
  // 이번 대상자 0, 예측자 1 (지난 판 점수가 남아 있으면 2)
  await expect
    .poll(async () => {
      const scores = [];
      for (const name of NAMES) scores.push(await players[name].getByTestId('my-score').innerText());
      return scores.sort();
    }, { timeout: 2000 })
    .toEqual(['0', '1']);
});

test('(a2) 한 판 더: 접속이 끊긴 참여자는 정리하고 남은 사람은 유지', async ({ context }) => {
  test.setTimeout(90_000);
  const { host, code, players } = await setup(context);
  await playGame(host, players);
  await players['다라'].close();
  await expect(async () => {
    const ps = (await callApi(host, 'listPlayers', code)) as unknown[];
    expect(ps).toHaveLength(2);
  }).toPass();
  // 오프라인 감지(최대 6초 + 동기화) 후
  await host.waitForTimeout(7500);
  await host.getByTestId('play-again').click();
  await expect(host.getByTestId('start-game')).toBeDisabled(); // 1명만 남음
  const ps = (await callApi(host, 'listPlayers', code)) as { name: string }[];
  expect(ps.map((p) => p.name)).toEqual(['가나']);
  await expect(players['가나'].getByTestId('next-round-wait')).toBeVisible();
});

test('(b) 단계 전환이 폴링(8초)을 기다리지 않고 1초 안에 반영된다', async ({ context }) => {
  const { host, players } = await setup(context);
  await host.getByTestId('start-game').click();
  for (const name of NAMES) await expect(players[name].getByText(/바로 나!|^(가나|다라)$/).first()).toBeVisible({ timeout: 1000 });

  // 방장이 '질문 보기' → 참여자 화면에 A/B
  await host.getByTestId('show-question').click();
  for (const name of NAMES) {
    await expect(players[name].getByTestId('choice-A')).toBeVisible({ timeout: 1000 });
    await expect(players[name].getByTestId('choice-B')).toBeVisible({ timeout: 1000 });
  }
  await expect(host.getByTestId('progress')).toHaveText('제출 0/2');

  // 참여자 제출 → 본인은 즉시 '제출 완료', 방장 제출 현황이 1초 안에 갱신
  await players['가나'].getByTestId('choice-A').click();
  await expect(players['가나'].getByTestId('submitted')).toBeVisible({ timeout: 1000 });
  await expect(host.getByTestId('progress')).toHaveText('제출 1/2', { timeout: 1000 });
  await players['다라'].getByTestId('choice-B').click();
  await expect(host.getByTestId('progress')).toHaveText('제출 2/2', { timeout: 1000 });

  // 공개 → 참여자 판정이 1초 안에
  await host.getByTestId('reveal').click();
  for (const name of NAMES) await expect(players[name].getByTestId('my-score')).toBeVisible({ timeout: 1000 });
});

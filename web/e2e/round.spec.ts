import { expect, test, type Page } from '@playwright/test';

const NAMES = ['가나', '다라', '마바'];

/** 참여자 탭에서 MockApi를 직접 호출 (RLS 흉내가 UI 밖에서도 막는지 확인용) */
const callApi = (page: Page, method: string, ...args: unknown[]) =>
  page.evaluate(
    async ([m, a]) => {
      const api = (window as unknown as { __wul: { api: Record<string, (...x: unknown[]) => Promise<unknown>> } }).__wul.api;
      try {
        return { ok: true, value: await api[m as string](...(a as unknown[])) };
      } catch (e) {
        return { ok: false, code: (e as { code?: string }).code };
      }
    },
    [method, args] as const,
  );

test('방장 1 + 참여자 3: 한 라운드를 끝까지 돌리고 다음 질문으로', async ({ context }) => {
  // 같은 컨텍스트의 탭끼리 localStorage/BroadcastChannel을 공유한다 (참여자 구분은 sessionStorage)
  const host = await context.newPage();
  await host.goto('/?mock=1#/');
  await host.getByTestId('create-room').click();
  await expect(host.getByTestId('room-code')).toBeVisible();
  const code = (await host.getByTestId('room-code').innerText()).trim();
  expect(code).toMatch(/^[A-Z2-9]{4}$/);
  expect(code).not.toMatch(/[01OI]/);
  const url = (await host.getByTestId('join-url').innerText()).trim();
  expect(url).toContain(`#/j/${code}`);
  await expect(host.getByTestId('qr')).toBeVisible();

  // 2명 미만이면 시작 불가
  await expect(host.getByTestId('start-game')).toBeDisabled();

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
  await host.getByTestId('per-target-select').selectOption('2');

  await expect(host.getByTestId('start-game')).toBeEnabled();
  await host.getByTestId('start-game').click();

  // 대상자 소개: 한 명만 "바로 나!"
  await expect(host.getByTestId('intro-target')).toBeVisible();
  const targetName = (await host.getByTestId('intro-target').innerText()).replace('!', '').trim();
  expect(NAMES).toContain(targetName);
  for (const name of NAMES) {
    if (name === targetName) await expect(players[name].getByText('바로 나!')).toBeVisible();
    else await expect(players[name].getByText(targetName)).toBeVisible();
  }
  const [right, wrong] = NAMES.filter((n) => n !== targetName);

  await host.getByTestId('show-question').click();
  const q1 = await host.locator('.ab').innerText();
  for (const name of NAMES) await expect(players[name].getByTestId('choice-A')).toBeVisible();
  await expect(host.getByTestId('progress')).toHaveText('제출 0/3');
  await expect(host.getByTestId('reveal')).toHaveCount(0);

  // 제출: 대상자 A, right A(정답), wrong B(오답)
  await players[targetName].getByTestId('choice-A').click();
  await players[right].getByTestId('choice-A').click();
  await expect(host.getByTestId('progress')).toHaveText('제출 2/3');
  await expect(host.getByTestId('waiting')).toContainText(wrong);
  await expect(host.getByTestId('reveal')).toHaveCount(0);

  // 공개 전: 참여자는 남의 답을 볼 수 없다 (UI, API 모두)
  const rightId = (await callApi(players[right], 'getUserId')).value as string;
  const listed = (await callApi(players[right], 'listAnswers', code, '0-0')).value as { player_id: string }[];
  expect(listed.map((a) => a.player_id)).toEqual([rightId]);
  await expect(players[right].getByTestId('submitted')).toBeVisible();
  await expect(players[right].getByTestId('verdict')).toHaveCount(0);
  // 아직 안 낸 사람 입장에서도 남의 답 0건
  const wrongView = (await callApi(players[wrong], 'listAnswers', code, '0-0')).value as unknown[];
  expect(wrongView).toHaveLength(0);
  // 참여자는 방 상태 변경·지난 라운드/중복 제출 불가
  expect((await callApi(players[right], 'updateRoom', code, { status: 'reveal' })).code).toBe('forbidden');
  expect((await callApi(players[wrong], 'submitAnswer', code, '0-1', 'A')).code).toBe('forbidden');
  expect((await callApi(players[right], 'submitAnswer', code, '0-0', 'B')).code).toBe('conflict');
  expect((await callApi(players[right], 'setScores', code, { [rightId]: 99 })).code).toBe('forbidden');

  await players[wrong].getByTestId('choice-B').click();
  await expect(host.getByTestId('progress')).toHaveText('제출 3/3');
  await expect(host.getByTestId('all-submitted')).toBeVisible();

  await host.getByTestId('reveal').click();
  await expect(host.getByTestId('correct-list')).toHaveText(right);
  await expect(host.getByTestId('wrong-list')).toHaveText(wrong);

  // 공개 후 참여자 화면과 점수
  await expect(players[right].getByTestId('verdict')).toHaveText('맞았어요!');
  await expect(players[wrong].getByTestId('verdict')).toHaveText('틀렸어요');
  await expect(players[right].getByTestId('my-score')).toHaveText('1');
  await expect(players[wrong].getByTestId('my-score')).toHaveText('0');
  await expect(players[targetName].getByTestId('my-score')).toHaveText('0');
  await expect(players[targetName].getByText('1명이 맞혔어요')).toBeVisible();
  const afterReveal = (await callApi(players[right], 'listAnswers', code, '0-0')).value as unknown[];
  expect(afterReveal).toHaveLength(3);
  await expect(host.getByTestId(`score-${right}`)).toContainText('1');
  await expect(host.getByTestId(`score-${wrong}`)).toContainText('0');

  // 공개를 되돌려(updateRoom 실패 후 재시도 상황) 같은 공개를 한 번 더 눌러도 점수는 그대로
  expect(((await callApi(host, 'listAllAnswers', code)).value as unknown[]).length).toBe(3);
  await callApi(host, 'updateRoom', code, { status: 'choosing' });
  await expect(host.getByTestId('reveal')).toBeVisible();
  await host.getByTestId('reveal').click();
  await expect(host.getByTestId('correct-list')).toHaveText(right);
  await expect(players[right].getByTestId('my-score')).toHaveText('1');
  await expect(players[wrong].getByTestId('my-score')).toHaveText('0');
  await expect(players[targetName].getByTestId('my-score')).toHaveText('0');
  await expect(host.getByTestId(`score-${right}`)).toContainText('1');

  // 이야기 타임: 틀린 사람에게 꼬리 질문
  await host.getByTestId('to-talk').click();
  await expect(host.getByTestId('talk')).toContainText(targetName);
  await expect(host.getByTestId('next')).toHaveText('다음 질문');

  // 다음 질문: 같은 대상자, 새 질문, 제출 상태 초기화
  await host.getByTestId('next').click();
  await expect(host.getByTestId('progress')).toHaveText('제출 0/3');
  await expect(host.locator('.host-head')).toContainText('질문 2/2');
  expect(await host.locator('.ab').innerText()).not.toBe(q1);
  for (const name of NAMES) await expect(players[name].getByTestId('choice-A')).toBeVisible();
  // 점수는 유지된다
  const scores = Object.fromEntries(
    ((await callApi(host, 'listPlayers', code)).value as { name: string; score: number }[]).map((p) => [p.name, p.score]),
  );
  expect(scores).toEqual({ [targetName]: 0, [right]: 1, [wrong]: 0 });
});

test('방장 새로고침 후 현재 상태에서 이어지고, 방장이 아닌 탭은 방장 화면을 못 쓴다', async ({ context }) => {
  const host = await context.newPage();
  await host.goto('/?mock=1#/');
  await host.getByTestId('create-room').click();
  const code = (await host.getByTestId('room-code').innerText()).trim();
  await host.reload();
  await expect(host.getByTestId('room-code')).toHaveText(code);

  const other = await context.newPage();
  await other.goto(`/?mock=1#/host/${code}`);
  await expect(other.getByText('이 방의 방장이 아니에요')).toBeVisible();
});

test('초대 링크: 대기실 링크로 입장하고, 복사 버튼은 "복사됐어요!"를 보여준다', async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const host = await context.newPage();
  await host.goto('/?mock=1#/');
  await host.getByTestId('create-room').click();
  const code = (await host.getByTestId('room-code').innerText()).trim();
  const url = (await host.getByTestId('join-url').innerText()).trim();

  await expect(host.getByTestId('copied-msg')).toHaveCount(0);
  await host.getByTestId('copy-link').click();
  await expect(host.getByTestId('copied-msg')).toHaveText('복사됐어요!');
  expect(await host.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await expect(host.getByTestId('copied-msg')).toHaveCount(0, { timeout: 5000 });

  // 복사된 링크로 참여자 입장
  const p = await context.newPage();
  await p.goto(url);
  await p.getByTestId('name-input').fill('초대');
  await p.getByTestId('join-btn').click();
  await expect(p.getByText('초대님, 입장했어요')).toBeVisible();
  await expect(host.getByTestId('player-list')).toContainText('초대');

  // 참여자 대기 화면의 초대 버튼 (share 없는 데스크톱 → 복사)
  await p.getByTestId('invite-btn').click();
  await expect(p.getByTestId('invite-msg')).toContainText('복사했어요');
  expect(await p.evaluate(() => navigator.clipboard.readText())).toBe(url);

  // 시작 후에는 초대 버튼이 사라진다
  const q = await context.newPage();
  await q.goto(url);
  await q.getByTestId('name-input').fill('둘째');
  await q.getByTestId('join-btn').click();
  await expect(host.getByTestId('start-game')).toBeEnabled();
  await host.getByTestId('start-game').click();
  await expect(p.getByTestId('invite-btn')).toHaveCount(0);
  expect(code).toBeTruthy();
});

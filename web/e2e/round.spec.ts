import { expect, test, type Page } from '@playwright/test';
import { api, callApi, createRoomAsHost, joinAs, setupRoom, targetOf, uidOf } from './helpers';

const NAMES = ['가나', '다라', '마바']; // 가나 = 방을 만든 사람 (같이 플레이하고 진행 바가 붙는다)

test('방 만든 사람 포함 3명: 한 라운드를 끝까지 돌리고 다음 질문으로 (모든 폰에 질문·결과)', async ({ context }) => {
  // 같은 컨텍스트의 탭끼리 localStorage/BroadcastChannel을 공유한다 (참여자 구분은 sessionStorage)
  const { host, code, url } = await createRoomAsHost(context, NAMES[0]);
  expect(code).toMatch(/^[A-Z2-9]{4}$/);
  expect(code).not.toMatch(/[01OI]/);
  expect(url).toContain(`#/j/${code}`);
  await expect(host.getByTestId('qr')).toBeVisible();
  await expect(host.getByTestId('host-bar')).toBeVisible();

  // 혼자(방장 1명)이면 시작 불가
  await expect(host.getByTestId('start-game')).toBeDisabled();

  const players: Record<string, Page> = { [NAMES[0]]: host };
  for (const name of NAMES.slice(1)) players[name] = await joinAs(context, url, name);
  for (const name of NAMES) await expect(host.getByTestId('player-list')).toContainText(name);
  // 참여자 폰에는 진행 바가 없다
  for (const name of NAMES.slice(1)) await expect(players[name].getByTestId('host-bar')).toHaveCount(0);
  await host.getByTestId('per-target-select').selectOption('2');

  await expect(host.getByTestId('start-game')).toBeEnabled();
  await host.getByTestId('start-game').click();

  // 대상자 소개: 모든 폰에 보인다. 한 명만 "바로 나!"
  const targetName = await targetOf(host, code);
  expect(NAMES).toContain(targetName);
  for (const name of NAMES) {
    await expect(players[name].getByTestId('intro-heading')).toBeVisible();
    if (name === targetName) await expect(players[name].getByText('바로 나!')).toBeVisible();
    else await expect(players[name].getByTestId('intro-heading')).toHaveText(targetName);
  }
  const [right, wrong] = NAMES.filter((n) => n !== targetName);

  await host.getByTestId('show-question').click();
  // 모든 폰(방장 폰 포함)에 질문이 나온다: 주인공은 "솔직해지기" 문구
  for (const name of NAMES) await expect(players[name].getByTestId('choice-A')).toBeVisible();
  await expect(players[targetName].getByText('이 순간만은 솔직해지기!')).toBeVisible();
  await expect(players[right].getByText(`${targetName}는 뭘 골랐을까?`)).toBeVisible();
  await expect(host.getByTestId('progress')).toHaveText('제출 0/3');
  await expect(host.getByTestId('reveal')).toHaveCount(0);
  await expect(host.getByText('주인공이 제출해야 공개할 수 있어요')).toBeVisible();

  // 제출: 대상자 A, right A(정답), wrong B(오답). 방장 폰도 똑같이 답한다
  await players[targetName].getByTestId('choice-A').click();
  await expect(host.getByTestId('progress')).toHaveText('제출 1/3');
  await players[right].getByTestId('choice-A').click();
  await expect(host.getByTestId('progress')).toHaveText('제출 2/3');
  await expect(host.getByTestId('waiting')).toContainText(wrong);
  await expect(host.getByTestId('reveal')).toHaveCount(0);
  // 참여자 폰에도 제출 현황이 보인다 (누가 냈는지/선택지는 아니다)
  const other = NAMES.find((n) => n !== NAMES[0] && n !== targetName)!;
  await expect(players[other].locator('[data-testid="submit-count"], [data-testid="submitted"]').first()).toBeVisible();

  // 공개 전: 방장도 남의 선택을 볼 수 없다 (API, DOM 모두). 내 답만 읽힌다
  const hostId = await uidOf(host);
  const mine = await api<{ player_id: string }[]>(host, 'listAnswers', code, '0-0');
  expect(mine.every((a) => a.player_id === hostId)).toBe(true);
  const all = await api<{ player_id: string }[]>(host, 'listAllAnswers', code);
  expect(all.every((a) => a.player_id === hostId)).toBe(true);
  await expect(host.locator('.ab-item.picked, [data-testid="wrong-list"], [data-testid="correct-list"], [data-testid="verdicts"]')).toHaveCount(0);
  // 제출 현황 RPC: 누가 냈는지만, 선택지 없이
  const subs = await api<string[]>(host, 'roundSubmissions', code);
  expect(subs).toHaveLength(2);
  expect(typeof subs[0]).toBe('string');
  // 참여자도 마찬가지
  const rightId = await uidOf(players[right]);
  const listed = await api<{ player_id: string }[]>(players[right], 'listAnswers', code, '0-0');
  expect(listed.map((a) => a.player_id)).toEqual([rightId]);
  await expect(players[right].getByTestId('submitted')).toBeVisible();
  await expect(players[right].getByTestId('verdict')).toHaveCount(0);
  const wrongView = await api<unknown[]>(players[wrong], 'listAnswers', code, '0-0');
  expect(wrongView).toHaveLength(0);
  // 참여자는 방 상태 변경·지난 라운드/중복 제출 불가
  if (right !== NAMES[0]) expect((await callApi(players[right], 'updateRoom', code, { status: 'reveal' })).ok).toBe(false);
  expect((await callApi(players[wrong], 'submitAnswer', code, '0-1', 'A')).ok).toBe(false);
  expect((await callApi(players[right], 'submitAnswer', code, '0-0', 'B')).ok).toBe(false);
  if (wrong !== NAMES[0]) expect((await callApi(players[wrong], 'setScores', code, { [rightId]: 99 })).ok).toBe(false);

  await players[wrong].getByTestId('choice-B').click();
  await expect(host.getByTestId('progress')).toHaveText('제출 3/3');
  await expect(host.getByTestId('all-submitted')).toBeVisible();

  await host.getByTestId('reveal').click();
  // 모든 폰에 대상자의 선택과 틀린 사람이 나온다
  for (const name of NAMES) {
    await expect(players[name].getByTestId('correct-list')).toHaveText(right);
    await expect(players[name].getByTestId('wrong-list')).toHaveText(wrong);
    await expect(players[name].locator('.ab-item.picked')).toHaveCount(1);
  }

  // 내 결과와 점수
  await expect(players[right].getByTestId('verdict')).toHaveText('맞았어요!');
  await expect(players[wrong].getByTestId('verdict')).toHaveText('틀렸어요');
  await expect(players[right].getByTestId('my-score')).toHaveText('1');
  await expect(players[wrong].getByTestId('my-score')).toHaveText('0');
  await expect(players[targetName].getByTestId('my-score')).toHaveText('0');
  await expect(players[targetName].getByText('1명이 맞혔어요')).toBeVisible();
  const afterReveal = await api<unknown[]>(players[right], 'listAnswers', code, '0-0');
  expect(afterReveal).toHaveLength(3);
  // 공개 후에는 방장도 전부 읽을 수 있다
  expect((await api<unknown[]>(host, 'listAllAnswers', code))).toHaveLength(3);
  await expect(host.getByTestId(`score-${right}`)).toContainText('1');
  await expect(host.getByTestId(`score-${wrong}`)).toContainText('0');

  // 공개를 되돌려(updateRoom 실패 후 재시도 상황) 같은 공개를 한 번 더 눌러도 점수는 그대로
  await api(host, 'updateRoom', code, { status: 'choosing' });
  await expect(host.getByTestId('reveal')).toBeVisible();
  await host.getByTestId('reveal').click();
  await expect(players[right].getByTestId('correct-list')).toHaveText(right);
  await expect(players[right].getByTestId('my-score')).toHaveText('1');
  await expect(players[wrong].getByTestId('my-score')).toHaveText('0');
  await expect(players[targetName].getByTestId('my-score')).toHaveText('0');
  await expect(host.getByTestId(`score-${right}`)).toContainText('1');

  // 이야기 타임: 모든 폰에 주인공에게 꼬리 질문
  await host.getByTestId('to-talk').click();
  for (const name of NAMES) await expect(players[name].getByTestId('talk')).toContainText(targetName);
  await expect(host.getByTestId('next')).toHaveText('다음 질문');

  // 다음 질문: 같은 대상자, 새 질문, 제출 상태 초기화
  const q1 = await host.locator('.ab').innerText();
  await host.getByTestId('next').click();
  await expect(host.getByTestId('progress')).toHaveText('제출 0/3');
  await expect(host.getByTestId('head-progress')).toContainText('질문 2/2');
  for (const name of NAMES) await expect(players[name].getByTestId('choice-A')).toBeVisible();
  expect(await players[targetName].locator('.choice-row').innerText()).not.toBe(q1);
  // 점수는 유지된다
  const scores = Object.fromEntries(
    (await api<{ name: string; score: number }[]>(host, 'listPlayers', code)).map((p) => [p.name, p.score]),
  );
  expect(scores).toEqual({ [targetName]: 0, [right]: 1, [wrong]: 0 });
});

test('방 만든 사람 새로고침 후 이어지고, /host/코드 옛 주소는 폰 화면으로 가며 남에게는 진행 바가 없다', async ({ context }) => {
  const { host, code } = await createRoomAsHost(context);
  await host.reload();
  await expect(host.getByTestId('room-code')).toHaveText(code);
  await expect(host.getByTestId('host-bar')).toBeVisible();

  const other = await context.newPage();
  await other.goto(`/?mock=1#/host/${code}`);
  await expect(other).toHaveURL(new RegExp(`#/j/${code}$`));
  await expect(other.getByTestId('name-input')).toBeVisible();
  await expect(other.getByTestId('host-bar')).toHaveCount(0);
  // 홈의 "진행 중인 방으로 돌아가기"도 폰 화면 (이미 참여자라 이름을 다시 묻지 않는다)
  await host.getByTestId('home-btn').click();
  await host.getByTestId('resume-room').click();
  await expect(host).toHaveURL(new RegExp(`#/j/${code}$`));
  await expect(host.getByTestId('room-code')).toHaveText(code);
  await expect(host.getByTestId('name-input')).toHaveCount(0);
});

test('초대 링크: 대기실 링크로 입장하고, 복사 버튼은 "복사됐어요!"를 보여준다', async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { host, url } = await createRoomAsHost(context, '가나');

  await expect(host.getByTestId('copied-msg')).toHaveCount(0);
  await host.getByTestId('copy-link').click();
  await expect(host.getByTestId('copied-msg')).toHaveText('복사됐어요!');
  expect(await host.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await expect(host.getByTestId('copied-msg')).toHaveCount(0, { timeout: 5000 });

  // 복사된 링크로 참여자 입장
  const p = await joinAs(context, url, '초대');
  await expect(host.getByTestId('player-list')).toContainText('초대');

  // 참여자 대기 화면의 초대 버튼 (share 없는 데스크톱 → 복사)
  await p.getByTestId('invite-btn').click();
  await expect(p.getByTestId('invite-msg')).toContainText('복사했어요');
  expect(await p.evaluate(() => navigator.clipboard.readText())).toBe(url);

  // 시작 후에는 초대 버튼이 사라진다
  await expect(host.getByTestId('start-game')).toBeEnabled();
  await host.getByTestId('start-game').click();
  await expect(p.getByTestId('invite-btn')).toHaveCount(0);
});

test('참여자 폰에는 진행 바가 없고, 방 만든 사람 폰에만 있다 (단계마다 버튼이 바뀐다)', async ({ context }) => {
  const { host, code, players } = await setupRoom(context, ['가나', '다라'], { perTarget: 1 });
  await expect(host.getByTestId('host-bar')).toBeVisible();
  await expect(players['다라'].getByTestId('host-bar')).toHaveCount(0);
  await host.getByTestId('start-game').click();
  await expect(host.getByTestId('show-question')).toBeVisible();
  await expect(players['다라'].getByTestId('show-question')).toHaveCount(0);
  await host.getByTestId('show-question').click();
  const target = await targetOf(host, code);
  await players[target].getByTestId('choice-A').click();
  const other = target === '가나' ? '다라' : '가나';
  await players[other].getByTestId('choice-B').click();
  await expect(host.getByTestId('reveal')).toBeVisible();
  await expect(players['다라'].getByTestId('reveal')).toHaveCount(0);
});

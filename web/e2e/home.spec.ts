import { expect, test } from '@playwright/test';
import { createRoomAsHost, joinAs, setupRoom } from './helpers';

test('대기실에서 홈 버튼 → 홈 → "진행 중인 방으로 돌아가기"로 복귀', async ({ context }) => {
  const { host: page, code } = await createRoomAsHost(context, '가나');
  await page.getByTestId('home-btn').click(); // 대기실은 확인 없이 바로 이동
  await expect(page.getByTestId('home-modal')).toHaveCount(0);
  await expect(page.getByTestId('create-room')).toBeVisible();
  await expect(page.getByTestId('resume-room')).toContainText(code);
  await page.getByTestId('resume-room').click();
  await expect(page.getByTestId('room-code')).toHaveText(code);
  await expect(page.getByTestId('host-bar')).toBeVisible();
});

test('진행 중 홈 버튼: 모달 취소는 그대로, 홈으로는 이동 후 복귀하면 같은 상태', async ({ context }) => {
  const { host, code, url, players } = await setupRoom(context, ['가나', '다라'], { perTarget: 1 });
  await host.getByTestId('start-game').click();
  await host.getByTestId('show-question').click();
  await expect(host.getByTestId('progress')).toBeVisible();

  // 취소: 그대로
  await host.getByTestId('home-btn').click();
  await expect(host.getByTestId('home-modal')).toContainText('방은 그대로 남아요');
  await host.getByTestId('home-cancel').click();
  await expect(host.getByTestId('home-modal')).toHaveCount(0);
  await expect(host.getByTestId('progress')).toHaveText('제출 0/2');

  // 홈으로 → 복귀
  await host.getByTestId('home-btn').click();
  await host.getByTestId('home-confirm').click();
  await expect(host.getByTestId('create-room')).toBeVisible();
  await host.getByTestId('resume-room').click();
  await expect(host.getByTestId('progress')).toHaveText('제출 0/2');

  // 참여자 나가기: 진행 중이면 모달, 홈으로 후 같은 링크로 복귀
  const p = players['다라'];
  await p.getByTestId('leave-btn').click();
  await p.getByTestId('home-cancel').click();
  await expect(p.getByTestId('choice-A')).toBeVisible();
  await p.getByTestId('leave-btn').click();
  await p.getByTestId('home-confirm').click();
  await expect(p.getByTestId('code-input')).toBeVisible();
  await p.goto(url);
  await expect(p.getByTestId('choice-A')).toBeVisible();
  expect(code).toHaveLength(4);
});

test('홈의 "방 나가기": 모달 취소는 그대로, 확인하면 이어하기 버튼이 사라진다', async ({ context }) => {
  const { host: page, code } = await createRoomAsHost(context, '가나');
  await page.getByTestId('home-btn').click();
  await expect(page.getByTestId('resume-room')).toContainText(code);
  await page.getByTestId('resume-close').click();
  await page.getByTestId('close-cancel').click();
  await expect(page.getByTestId('resume-room')).toBeVisible();
  await page.getByTestId('resume-close').click();
  await page.getByTestId('close-confirm').click();
  await expect(page.getByTestId('resume-room')).toHaveCount(0);
  await expect(page.getByTestId('resume-close')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('create-room')).toBeVisible();
  await expect(page.getByTestId('resume-room')).toHaveCount(0);
});

test('방장이 방 닫기 → 참여자 화면에 "방장이 방을 닫았어요", 방장은 홈으로', async ({ context }) => {
  const { host, url } = await createRoomAsHost(context, '방장');
  const p = await joinAs(context, url, '가나');

  await host.getByTestId('close-room-btn').click();
  await expect(host.getByTestId('close-modal')).toContainText('다시 열 수 없어요');
  await host.getByTestId('close-confirm').click();
  await expect(host.getByTestId('create-room')).toBeVisible();
  await expect(host.getByTestId('resume-room')).toHaveCount(0);

  await expect(p.getByTestId('room-closed')).toContainText('방장이 방을 닫았어요');
  await p.getByTestId('closed-home').click();
  await expect(p.getByTestId('create-room')).toBeVisible();

  // 닫힌 코드로 다시 들어오면 기존 "찾을 수 없어요"
  await p.goto(url);
  await expect(p.getByText('방을 찾을 수 없어요')).toBeVisible();
});

test('홈의 코드 입장: 없는 방 코드는 홈에 머물며 안내, 있는 방은 입장 화면으로', async ({ context }) => {
  const { code } = await createRoomAsHost(context, '방장');

  const p = await context.newPage();
  await p.goto('/?mock=1#/');
  const missing = code === 'ZZZZ' ? 'YYYY' : 'ZZZZ';
  await p.getByTestId('code-input').fill(missing);
  await p.getByTestId('join-by-code').click();
  await expect(p.getByRole('alert')).toContainText(`${missing} 방을 찾을 수 없어요`);
  await expect(p.getByTestId('code-input')).toBeVisible(); // 홈 그대로
  expect(new URL(p.url()).hash).toBe('#/');

  await p.getByTestId('code-input').fill(code);
  await p.getByTestId('join-by-code').click();
  await expect(p.getByTestId('name-input')).toBeVisible();
});

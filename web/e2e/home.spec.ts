import { expect, test } from '@playwright/test';

test('대기실에서 홈 버튼 → 홈 → "진행 중인 방으로 돌아가기"로 복귀', async ({ page }) => {
  await page.goto('/?mock=1#/');
  await page.getByTestId('create-room').click();
  const code = (await page.getByTestId('room-code').innerText()).trim();
  await page.getByTestId('home-btn').click(); // 대기실은 확인 없이 바로 이동
  await expect(page.getByTestId('home-modal')).toHaveCount(0);
  await expect(page.getByTestId('create-room')).toBeVisible();
  await expect(page.getByTestId('resume-room')).toContainText(code);
  await page.getByTestId('resume-room').click();
  await expect(page.getByTestId('room-code')).toHaveText(code);
});

test('진행 중 홈 버튼: 모달 취소는 그대로, 홈으로는 이동 후 복귀하면 같은 상태', async ({ context }) => {
  const host = await context.newPage();
  await host.goto('/?mock=1#/');
  await host.getByTestId('create-room').click();
  const code = (await host.getByTestId('room-code').innerText()).trim();
  const url = (await host.getByTestId('join-url').innerText()).trim();
  const names = ['가나', '다라'];
  const pages = [];
  for (const n of names) {
    const p = await context.newPage();
    await p.goto(url);
    await p.getByTestId('name-input').fill(n);
    await p.getByTestId('join-btn').click();
    await expect(p.getByText(`${n}님, 입장했어요`)).toBeVisible();
    pages.push(p);
  }
  await expect(host.getByTestId('player-list')).toContainText('다라');
  await host.getByTestId('start-game').click();
  await expect(host.getByTestId('intro-target')).toBeVisible();
  const target = (await host.getByTestId('intro-target').innerText()).trim();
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
  void target;

  // 참여자 나가기: 진행 중이면 모달, 홈으로 후 같은 링크로 복귀
  const p = pages[0];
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

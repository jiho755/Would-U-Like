import { expect, test } from '@playwright/test';

test('같은 방 닉네임 중복은 막고, 다른 이름은 입장', async ({ context }) => {
  const host = await context.newPage();
  await host.goto('/?mock=1#/');
  await host.getByTestId('create-room').click();
  const url = (await host.getByTestId('join-url').innerText()).trim();

  const first = await context.newPage();
  await first.goto(url);
  await first.getByTestId('name-input').fill('JiHo');
  await first.getByTestId('join-btn').click();
  await expect(first.getByText('JiHo님, 입장했어요')).toBeVisible();

  const second = await context.newPage();
  await second.setViewportSize({ width: 390, height: 800 });
  await second.goto(url);
  const input = second.getByTestId('name-input');
  await input.fill('  jiho ');
  await second.getByTestId('join-btn').click();
  const msg = '이미 같은 닉네임이 있어요. 다른 닉네임을 정해 주세요';
  await expect(second.getByTestId('name-error')).toHaveText(msg);
  await expect(input).toHaveValue('  jiho ');
  await expect(input).toBeFocused();
  await expect(second.getByText('이름을 알려주세요')).toBeVisible();

  await input.fill('다른이름');
  await expect(second.getByTestId('name-error')).toHaveCount(0);
  await second.getByTestId('join-btn').click();
  await expect(second.getByText('다른이름님, 입장했어요')).toBeVisible();
});

import { expect, test } from '@playwright/test';
import { createRoomAsHost } from './helpers';

test('같은 방 닉네임 중복은 막고, 다른 이름은 입장 (방 만든 사람 포함)', async ({ context }) => {
  const { url } = await createRoomAsHost(context, 'JiHo'); // 방 만든 사람도 같은 규칙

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

test('방을 만든 사람도 닉네임을 정해야 대기실(QR)이 보인다', async ({ context }) => {
  const host = await context.newPage();
  await host.setViewportSize({ width: 390, height: 844 });
  await host.goto('/?mock=1#/');
  await host.getByTestId('create-room').click();
  await expect(host.getByText('이름을 알려주세요')).toBeVisible();
  await expect(host.getByTestId('qr')).toHaveCount(0);
  await host.getByTestId('name-input').fill('방장님');
  await host.getByTestId('join-btn').click();
  await expect(host.getByText('방장님님, 입장했어요')).toBeVisible();
  await expect(host.getByTestId('qr')).toBeVisible();
  await expect(host.getByTestId('host-mark-방장님')).toBeVisible();
});

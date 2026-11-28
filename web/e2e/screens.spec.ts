import { expect, test, type Page } from '@playwright/test';
const NAMES = ['가나', '다라', '마바'];
const DIR = process.env.SHOT_DIR || '/home/claude/shots';
test('screens', async ({ context }) => {
  test.skip(!process.env.SHOTS, 'manual screenshots only');
  const host = await context.newPage();
  await host.setViewportSize({ width: Number(process.env.HW || 390), height: Number(process.env.HH || 844) });
  const shot = (p: Page, n: string) => p.screenshot({ path: `${DIR}/${n}.png` });
  await host.goto('/?mock=1#/'); await shot(host, '00-home');
  await host.getByTestId('create-room').click();
  await expect(host.getByTestId('room-code')).toBeVisible();
  const url = (await host.getByTestId('join-url').innerText()).trim();
  const players: Record<string, Page> = {};
  for (const name of NAMES) {
    const p = await context.newPage(); await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(url); if (name === NAMES[0]) await shot(p, '10-join');
    await p.getByTestId('name-input').fill(name); await p.getByTestId('join-btn').click();
    await expect(p.getByText(`${name}님, 입장했어요`)).toBeVisible(); players[name] = p;
  }
  await shot(players[NAMES[0]], '11-player-lobby');
  await shot(host, '01-host-lobby');
  await host.getByTestId('start-game').click();
  await expect(host.getByTestId('intro-target')).toBeVisible(); await shot(host, '02-host-intro');
  const t = (await host.getByTestId('intro-target').innerText()).replace('!', '').trim();
  const others = NAMES.filter((n) => n !== t);
  await host.getByTestId('show-question').click();
  await expect(players[t].getByTestId('choice-A')).toBeVisible();
  await shot(host, '03-host-choosing'); await shot(players[t], '12-player-target'); await shot(players[others[0]], '13-player-guess');
  await players[t].getByTestId('choice-A').click();
  await players[others[0]].getByTestId('choice-A').click();
  await players[others[1]].getByTestId('choice-B').click();
  await expect(host.getByTestId('all-submitted')).toBeVisible();
  await host.getByTestId('reveal').click(); await expect(host.getByTestId('correct-list')).toBeVisible();
  await shot(host, '04-host-reveal'); await shot(players[others[0]], '14-player-result');
  await host.getByTestId('to-talk').click(); await expect(host.getByTestId('talk')).toBeVisible();
  await shot(host, '05-host-talk');
});

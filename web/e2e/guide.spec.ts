import { expect, test } from '@playwright/test';

test('홈 우상단 가이드 버튼 → 가이드 페이지 → 홈 복귀', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?mock=1#/');
  const btn = page.getByTestId('guide-btn');
  await expect(btn).toBeVisible();
  const box = (await btn.boundingBox())!;
  expect(390 - (box.x + box.width)).toBeLessThan(30);
  expect(box.y).toBeLessThan(30);
  await btn.click();
  await expect(page).toHaveURL(/#\/guide$/);
  await expect(page.getByRole('heading', { name: '니픽내픽 가이드' })).toBeVisible();
  for (const h of ['한 줄 소개', '준비물', '1. 방 만들기 (방장)', '2. 참여하기 (참여자)', '3. 게임 설정 (방장)', '4. 게임 진행', '5. 점수', '6. 이야기 타임', '7. 게임 끝', '알아두면 좋아요']) {
    await expect(page.getByRole('heading', { name: h })).toHaveCount(1);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByTestId('guide-back').click();
  await expect(page.getByTestId('create-room')).toBeVisible();
});

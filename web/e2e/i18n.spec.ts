import { expect, test } from '@playwright/test';
import { api } from './helpers';

test('홈에서 English 선택 → 문구가 영어로, 새로고침해도 유지', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/?mock=1#/');
  // 브라우저 언어(ko-KR) → 한국어
  await expect(page.getByTestId('lang-btn')).toContainText('한국어');
  await expect(page.getByTestId('create-room')).toHaveText('방 만들기');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');

  await page.getByTestId('lang-btn').click();
  await expect(page.getByTestId('lang-ko')).toBeVisible();
  await expect(page.getByTestId('lang-en')).toBeVisible();
  await page.getByTestId('lang-en').click();

  await expect(page.getByTestId('lang-en')).toHaveCount(0); // 고르면 닫힌다
  await expect(page.getByTestId('lang-btn')).toContainText('English');
  await expect(page.getByTestId('create-room')).toHaveText('Create room');
  await expect(page.getByTestId('guide-btn')).toContainText('Guide');
  await expect(page.getByTestId('join-by-code')).toHaveText('Join with code');
  await expect(page.getByTestId('code-input')).toHaveAttribute('placeholder', '4-character room code');
  await expect(page.locator('h1.logo')).toHaveText('Nipick Naepick');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveTitle('Nipick Naepick');

  await page.reload();
  await expect(page.getByTestId('lang-btn')).toContainText('English');
  await expect(page.getByTestId('create-room')).toHaveText('Create room');
  expect(await page.evaluate(() => localStorage.getItem('wul:lang'))).toBe('en');

  // 가이드도 영어
  await page.getByTestId('guide-btn').click();
  await expect(page.getByTestId('guide-back')).toHaveText('← Home');
  await expect(page.getByTestId('guide-section').first()).toContainText('What you need');
});

test('언어 목록: 체크 표시, 바깥 탭/Esc 로 닫힘, 로고와 겹치지 않음 (360px)', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/?mock=1#/');
  const btn = page.getByTestId('lang-btn');
  await btn.click();
  await expect(page.getByTestId('lang-ko')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('lang-ko').locator('svg')).toHaveCount(1); // 체크
  await expect(page.getByTestId('lang-en').locator('svg')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('lang-ko')).toHaveCount(0);
  await btn.click();
  await page.locator('.tagline').click(); // 바깥
  await expect(page.getByTestId('lang-ko')).toHaveCount(0);

  // 가이드 버튼과 나란히, 로고 이미지와 겹치지 않는다 (영어에서 더 길어도)
  await btn.click();
  await page.getByTestId('lang-en').click();
  const lang = (await btn.boundingBox())!;
  const guide = (await page.getByTestId('guide-btn').boundingBox())!;
  const mark = (await page.locator('.logo-mark').boundingBox())!;
  const overlap = (a: typeof lang, b: typeof lang) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  expect(lang.x).toBeGreaterThanOrEqual(0);
  expect(lang.x + lang.width).toBeLessThan(guide.x);
  expect(guide.x + guide.width).toBeLessThanOrEqual(360);
  expect(overlap(lang, mark)).toBe(false);
  expect(overlap(guide, mark)).toBe(false);
  const logo = (await page.locator('h1.logo').boundingBox())!;
  expect(logo.x).toBeGreaterThanOrEqual(0);
  expect(logo.x + logo.width).toBeLessThanOrEqual(360);
});

test('English 로 방 만들기 → 대기실/진행 바/질문이 영어', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('wul:lang', 'en'));
  await page.goto('/?mock=1#/');
  await page.getByTestId('create-room').click();
  await expect(page.getByTestId('name-input')).toHaveAttribute('placeholder', 'Name (max 10 characters)');
  await expect(page.getByRole('heading', { name: "What's your name?" })).toBeVisible();
  await page.getByTestId('name-input').fill('Mina');
  await page.getByTestId('join-btn').click();

  await expect(page.getByText("Mina, you're in!")).toBeVisible();
  await expect(page.getByTestId('host-bar')).toContainText('Show on TV');
  await expect(page.getByTestId('start-game')).toHaveText('Start');
  await expect(page.getByTestId('pack-select').locator('option').first()).toHaveText('Everyday');
  await expect(page.getByTestId('level-select').locator('option').nth(2)).toHaveText('Spicy');

  // 혼자서도 시작할 수 있게 한 명 더 (mock API 로 참여)
  const code = (await page.getByTestId('room-code').innerText()).trim();
  const other = await page.context().newPage();
  await other.goto(`/?mock=1#/j/${code}`);
  await other.getByTestId('name-input').fill('Joon');
  await other.getByTestId('join-btn').click();
  await expect(other.getByText("Joon, you're in!")).toBeVisible();
  await expect(page.getByTestId('player-list')).toContainText('Joon');

  await page.getByTestId('start-game').click();
  await page.getByTestId('show-question').click();
  // 질문 카드와 UI 문구가 영어
  await expect(page.getByTestId('choice-A')).toBeVisible();
  await expect(page.getByTestId('head-progress')).toContainText('Question 1/3');
  const q = await api<{ question_id: string }>(page, 'getRoom', code);
  expect(q.question_id).toMatch(/^daily-\d{3}$/);
  const choiceText = await page.getByTestId('choice-A').innerText();
  expect(choiceText).toMatch(/^A\s*\S+/);
  expect(choiceText).not.toMatch(/[가-힣]/); // 영어 번역본이 있는 팩이므로 한글이 없어야 한다
  await other.close();
});

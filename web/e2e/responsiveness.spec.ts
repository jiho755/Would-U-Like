import { expect, test, type Page } from '@playwright/test';

/**
 * 반응성 측정: mock 백엔드에 서버 왕복 지연(lag)을 넣고, "누르는 순간 → 화면이 바뀌는 순간"을 페이지 안에서 잰다.
 * (Playwright 의 왕복/폴링 시간이 끼지 않도록 click() 직전과 MutationObserver 콜백의 performance.now() 차이)
 *
 * RESP_BASELINE=1 이면 숫자만 기록하고 단언은 하지 않는다 (개선 전 수치를 남길 때).
 * 개발 서버(vite dev)에서 재므로 절대값보다 "lag 대비 몇 배인가"를 본다.
 */
const LAG = 150;
const BASELINE = process.env.RESP_BASELINE === '1';
const URL = `/?mock=1&lag=${LAG}#/`;
const JOIN = (code: string) => `/?mock=1&lag=${LAG}#/j/${code}`;

type Row = { name: string; ms: number[]; limit: number };
const rows: Row[] = [];
const record = (name: string, ms: number, limit: number) => {
  const r = rows.find((x) => x.name === name);
  if (r) r.ms.push(ms); else rows.push({ name, ms: [ms], limit });
};

/** clickSel 을 누른 순간부터 appearSel 이 DOM 에 나타날 때까지 (ms). 5초 안에 안 나타나면 -1 */
async function measure(page: Page, clickSel: string, appearSel: string): Promise<number> {
  await page.locator(clickSel).waitFor({ state: 'visible' });
  await expect(page.locator(clickSel)).toBeEnabled();
  return page.evaluate(
    ([c, a]) =>
      new Promise<number>((resolve) => {
        const btn = document.querySelector(c) as HTMLElement;
        let t0 = 0;
        const done = (v: number) => { obs.disconnect(); clearTimeout(to); resolve(v); };
        const check = () => { if (document.querySelector(a)) done(performance.now() - t0); };
        const obs = new MutationObserver(check);
        obs.observe(document.body, { subtree: true, childList: true, attributes: true });
        const to = setTimeout(() => done(-1), 5000);
        t0 = performance.now();
        btn.click();
      }),
    [clickSel, appearSel] as const,
  );
}
const t = (id: string) => `[data-testid="${id}"]`;

test('반응성: 누르면 서버 왕복(150ms)을 기다리지 않고 화면이 바뀐다', async ({ context }) => {
  test.setTimeout(180_000);
  // 개발 서버가 모듈을 처음 변환하는 시간이 측정에 끼지 않도록 한 번 훑어 둔다
  const warm = await context.newPage();
  await warm.goto(URL);
  await warm.getByTestId('create-room').click();
  await warm.getByTestId('name-input').fill('워밍');
  await warm.getByTestId('join-btn').click();
  await expect(warm.getByTestId('room-code')).toBeVisible();
  const warmCode = (await warm.getByTestId('room-code').innerText()).trim();
  await warm.goto(JOIN(warmCode));
  await expect(warm.getByTestId('player-lobby')).toBeVisible();
  await warm.close();

  const host = await context.newPage();
  await host.setViewportSize({ width: 390, height: 844 });
  await host.goto(URL);
  await host.waitForTimeout(1500); // 홈에서 잠깐 머무는 동안 (프리패치가 있다면 이때 끝난다)
  // (d) 홈 "방 만들기" → 이름 화면 (방 만든 사람도 폰에서 닉네임을 정한다)
  record('(d) 방 만들기 → 이름 화면', await measure(host, t('create-room'), t('name-input')), LAG + 120);
  await host.getByTestId('name-input').fill('가나');
  record('(c) 방 만든 사람 이름 입력 → 대기실', await measure(host, t('join-btn'), t('room-code')), LAG + 120);
  const code = (await host.getByTestId('room-code').innerText()).trim();

  const names = ['다라', '마바'];
  const pages: Page[] = [host];
  for (let i = 0; i < names.length; i++) {
    const p = await context.newPage();
    await p.setViewportSize({ width: 390, height: 800 });
    await p.goto(URL);
    await p.waitForTimeout(1500);
    await p.getByTestId('code-input').fill(code);
    const e = await measure(p, t('join-by-code'), t('name-input'));
    if (i === 0) record('(e) 코드로 입장 → 이름 화면', e, LAG + 120);
    await p.getByTestId('name-input').fill(names[i]);
    const c = await measure(p, t('join-btn'), t('player-lobby'));
    if (i === 0) record('(c) 이름 입력 → 대기실', c, LAG + 120);
    pages.push(p);
  }
  for (const n of ['가나', ...names]) await expect(host.getByTestId('player-list')).toContainText(n);
  await host.getByTestId('per-target-select').selectOption('2');
  await host.waitForTimeout(600);

  // (a) 방장 폰의 진행 버튼
  record('(a) 시작하기', await measure(host, t('start-game'), t('intro-heading')), 100);
  record('(a) 질문 보기', await measure(host, t('show-question'), t('progress')), 100);

  // (b) 모든 폰(방장 폰 포함) A/B → "제출 완료"
  for (const p of pages) {
    await p.locator(t('choice-A')).waitFor({ state: 'visible' });
    record('(b) A/B → 제출 완료', await measure(p, t('choice-A'), t('submitted')), 100);
  }
  await expect(host.getByTestId('all-submitted')).toBeVisible();

  record('(a) 공개 → 공개 화면', await measure(host, t('reveal'), t('to-talk')), 100);
  await host.waitForTimeout(1500); // 서스펜스/서버 반영이 끝나길
  record('(a) 이야기 타임', await measure(host, t('to-talk'), t('talk')), 100);
  record('(a) 다음', await measure(host, t('next'), t('progress')), 100);

  const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const lines = rows.map((r) => `| ${r.name.padEnd(28)} | ${r.ms.map((v) => v.toFixed(0)).join(', ').padEnd(14)} | ${med(r.ms).toFixed(0).padStart(6)} ms | ${r.limit} ms |`);
  process.stdout.write(`\n[responsiveness lag=${LAG}ms ${BASELINE ? 'BASELINE' : 'AFTER'}]\n${lines.join('\n')}\n`);

  if (!BASELINE) {
    for (const r of rows) {
      expect(Math.min(...r.ms), `${r.name} 화면이 안 바뀜`).toBeGreaterThanOrEqual(0);
      expect(med(r.ms), `${r.name}`).toBeLessThan(r.limit);
    }
  }
});

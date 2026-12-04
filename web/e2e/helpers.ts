import { expect, type BrowserContext, type Page } from '@playwright/test';

type Api = Record<string, (...x: unknown[]) => Promise<unknown>>;

/** 탭 안의 MockApi 를 직접 호출 (RLS 흉내가 UI 밖에서도 막는지 확인용) */
export const callApi = (page: Page, method: string, ...args: unknown[]) =>
  page.evaluate(
    async ([m, a]) => {
      const api = (window as unknown as { __wul: { api: Api } }).__wul.api;
      try {
        return { ok: true as const, value: await api[m as string](...(a as unknown[])) };
      } catch (e) {
        return { ok: false as const, code: (e as { code?: string }).code, message: (e as Error).message };
      }
    },
    [method, args] as const,
  );

/** callApi 의 값만 (실패하면 던진다) */
export async function api<T = unknown>(page: Page, method: string, ...args: unknown[]): Promise<T> {
  const r = await callApi(page, method, ...args);
  if (!r.ok) throw new Error(`${method}: ${r.code} ${r.message}`);
  return r.value as T;
}

export const SLOW = { timeout: 15_000 };

/**
 * 폰으로 방 만들기: 홈 → 방 만들기 → 닉네임 → 대기실. 만든 사람도 같은 화면으로 플레이하고 진행 바가 붙는다.
 * qs: 주소의 쿼리 (예: '?mock=1&away=2500'), init: 페이지를 열기 전에 할 일 (addInitScript 등)
 */
export async function createRoomAsHost(context: BrowserContext, name = '가나', qs = '?mock=1', init?: (p: Page) => Promise<unknown>) {
  const host = await context.newPage();
  await host.setViewportSize({ width: 390, height: 844 });
  await init?.(host);
  await host.goto(`/${qs}#/`);
  await host.getByTestId('create-room').click();
  await host.getByTestId('name-input').fill(name);
  await host.getByTestId('join-btn').click();
  await expect(host.getByTestId('room-code')).toBeVisible();
  const code = (await host.getByTestId('room-code').innerText()).trim();
  const url = (await host.getByTestId('join-url').innerText()).trim();
  return { host, code, url };
}

/** 참여자 탭으로 입장 (uid 를 주면 같은 사람이 탭을 다시 여는 상황: 이름 입력 없이 이어서) */
export async function joinAs(context: BrowserContext, url: string, name: string, uid?: string, init?: (p: Page) => Promise<unknown>) {
  const p = await context.newPage();
  await p.setViewportSize({ width: 390, height: 844 });
  await init?.(p);
  if (uid) await p.addInitScript((id) => sessionStorage.setItem('wul:mock:uid', id), uid);
  await p.goto(url);
  if (!uid) {
    await p.getByTestId('name-input').fill(name);
    await p.getByTestId('join-btn').click();
    await expect(p.getByText(`${name}님, 입장했어요`)).toBeVisible();
  }
  return p;
}

/** 방장(첫 이름) + 나머지 참여자. players[이름] 은 그 사람의 탭 (방장 탭 포함) */
export async function setupRoom(context: BrowserContext, names: string[], opts: { qs?: string; perTarget?: number; init?: (p: Page) => Promise<unknown> } = {}) {
  const { host, code, url } = await createRoomAsHost(context, names[0], opts.qs, opts.init);
  const joinUrl = opts.qs ? url.replace(/\?mock=1/, opts.qs) : url;
  const players: Record<string, Page> = { [names[0]]: host };
  for (const n of names.slice(1)) players[n] = await joinAs(context, joinUrl, n, undefined, opts.init);
  for (const n of names) await expect(host.getByTestId('player-list')).toContainText(n);
  if (opts.perTarget) await host.getByTestId('per-target-select').selectOption(String(opts.perTarget));
  return { host, code, url: joinUrl, players };
}

/** 지금 주인공(대상자) 이름 (방 상태에서 읽는다) */
export async function targetOf(page: Page, code: string): Promise<string> {
  const room = await api<{ target_order: string[]; target_index: number }>(page, 'getRoom', code);
  const players = await api<{ id: string; name: string }[]>(page, 'listPlayers', code);
  return players.find((p) => p.id === room.target_order[room.target_index])!.name;
}

export const uidOf = (p: Page) => api<string>(p, 'getUserId');

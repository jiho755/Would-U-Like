import type { GameApi } from './GameApi';

export type { GameApi } from './GameApi';
export { ApiError } from './GameApi';

/** URL에 ?mock=1 이 있거나 VITE_BACKEND=mock 이면 MockApi */
export function isMockMode(): boolean {
  return new URLSearchParams(window.location.search).has('mock') || import.meta.env.VITE_BACKEND === 'mock';
}

let instance: GameApi | null = null;
let loading: Promise<GameApi> | null = null;

/**
 * 구현(supabase-js 등)은 별도 청크라서 처음 한 번 비동기로 받는다. 단일 인스턴스.
 * 첫 화면은 이걸 기다리지 않고 그리고, 서버가 필요한 동작에서만 기다린다.
 * 화면 덩어리(Host/Join/Result)는 App 의 lazy 로더가 이 Promise 를 먼저 기다리므로 그 안에서는 getApi() 를 바로 써도 된다.
 */
export function ensureApi(): Promise<GameApi> {
  if (instance) return Promise.resolve(instance);
  loading ??= (async () => {
    if (isMockMode()) {
      const { MockApi } = await import('./mockApi');
      instance = new MockApi();
      // E2E에서 RLS 동작(공개 전 남의 답 조회 불가)을 직접 확인할 수 있게 노출
      (window as unknown as { __wul?: unknown }).__wul = { api: instance };
    } else {
      const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
      const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
      if (!url || !key) throw new Error('VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY 가 필요해요 (?mock=1 로 테스트 모드 가능)');
      const { SupabaseApi } = await import('./supabaseApi');
      instance = new SupabaseApi(url, key);
    }
    return instance;
  })();
  loading.catch(() => { loading = null; }); // 실패하면 다음에 다시 시도
  return loading;
}

/** ensureApi() 가 끝난 뒤에만 쓴다 */
export function getApi(): GameApi {
  if (!instance) throw new Error('API 가 아직 준비되지 않았어요');
  return instance;
}

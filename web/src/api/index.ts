import type { GameApi } from './GameApi';
import { MockApi } from './mockApi';
import { SupabaseApi } from './supabaseApi';

export type { GameApi } from './GameApi';
export { ApiError } from './GameApi';

/** URL에 ?mock=1 이 있거나 VITE_BACKEND=mock 이면 MockApi */
export function isMockMode(): boolean {
  return new URLSearchParams(window.location.search).has('mock') || import.meta.env.VITE_BACKEND === 'mock';
}

let instance: GameApi | null = null;

export function getApi(): GameApi {
  if (instance) return instance;
  if (isMockMode()) {
    instance = new MockApi();
    // E2E에서 RLS 동작(공개 전 남의 답 조회 불가)을 직접 확인할 수 있게 노출
    (window as unknown as { __wul?: unknown }).__wul = { api: instance };
  } else {
    const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
    const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
    if (!url || !key) throw new Error('VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY 가 필요해요 (?mock=1 로 테스트 모드 가능)');
    instance = new SupabaseApi(url, key);
  }
  return instance;
}

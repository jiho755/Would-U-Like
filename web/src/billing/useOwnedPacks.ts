import { useEffect, useSyncExternalStore } from 'react';
import { ensureApi } from '../api';

/** 내가 가진 유료 팩 (서버 my_packs). 모듈 하나가 캐시하고 구매/복원 뒤에 새로고침한다 */
interface State { owned: readonly string[]; loaded: boolean }
let state: State = { owned: [], loaded: false };
const listeners = new Set<() => void>();
let inflight: Promise<void> | null = null;

const set = (next: State) => {
  if (next.loaded === state.loaded && next.owned.length === state.owned.length && next.owned.every((p, i) => p === state.owned[i])) return;
  state = next;
  listeners.forEach((l) => l());
};

/** 서버에서 다시 읽는다. 실패하면 이전 값을 유지 (던지지 않는다) */
export function refreshOwnedPacks(): Promise<void> {
  const run = async () => {
    try {
      const owned = await (await ensureApi()).myPacks();
      set({ owned: [...owned], loaded: true });
    } catch {
      set({ owned: state.owned, loaded: true });
    }
  };
  // 이미 읽는 중이면 그 뒤에 한 번 더 (먼저 시작한 읽기는 방금 한 구매를 모를 수 있다)
  const p: Promise<void> = (inflight ?? Promise.resolve()).then(run);
  inflight = p;
  void p.then(() => { if (inflight === p) inflight = null; });
  return p;
}

export const getOwnedPacks = (): readonly string[] => state.owned;

/** 테스트용 */
export function _resetOwnedPacks(): void {
  state = { owned: [], loaded: false };
  inflight = null;
  listeners.forEach((l) => l());
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

/** 보유 팩 목록. enabled=false 면 읽지 않는다. 처음 쓸 때 한 번 읽는다 */
export function useOwnedPacks(enabled = true): { owned: readonly string[]; loaded: boolean; refresh: () => Promise<void> } {
  const s = useSyncExternalStore(subscribe, () => state, () => state);
  useEffect(() => {
    if (enabled && !state.loaded) void refreshOwnedPacks();
  }, [enabled]);
  return { owned: s.owned, loaded: s.loaded, refresh: refreshOwnedPacks };
}

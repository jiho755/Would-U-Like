import { useEffect, useState } from 'react';
import { useLang } from './i18n';
import { getPackSync, loadPack, loadPacksFor, packOfId, setPackContext, subscribePacks } from './game/questions';
import type { Question, Room } from './game/types';

/**
 * 이 화면이 열려 있는 동안 유료 팩을 받을 근거(방 코드, TV 는 display key)를 서버에 보여준다.
 * 렌더 중에 먼저 설정해 (같은 컴포넌트의 usePack 이 바로 쓴다) 떠날 때 지운다
 */
export function usePackContext(code: string, key?: string): void {
  setPackContext({ code, key });
  useEffect(() => {
    setPackContext({ code, key });
    return () => setPackContext(null);
  }, [code, key]);
}

/**
 * 읽기에 실패하면 화면이 열려 있는 동안 다시 시도한다 (입장 전이라 아직 멤버가 아니었거나 잠금 반영이 늦은 경우).
 * 간격은 1.5초에서 시작해 6초까지 늘린다
 */
export const retryDelay = (n: number): number => Math.min(1500 * 2 ** n, 6000);

/** 팩 하나를 읽는다. 읽는 동안 null. packId 가 바뀌면 미리 읽어 둔다 */
export function usePack(packId: string | null | undefined): Question[] | null {
  const lang = useLang(); // 언어가 바뀌면 그 언어의 팩을 다시 읽는다
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!packId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (n: number) => {
      void loadPack(packId, lang)
        .then(() => { if (alive) setTick((t) => t + 1); })
        .catch(() => { if (alive) timer = setTimeout(() => attempt(n + 1), retryDelay(n)); });
    };
    attempt(0);
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [packId, lang]);
  return packId ? getPackSync(packId, lang) : null;
}

/** 질문 하나. 팩을 아직 읽는 중이면 null (undefined 를 그리지 않게 호출 쪽에서 로딩 표시) */
export function useQuestion(id: string | null | undefined): Question | null {
  const pack = usePack(id ? packOfId(id) : null);
  if (!id || !pack) return null;
  return pack.find((q) => q.id === id) ?? null;
}

/** 방에서 쓴 모든 질문의 팩(명장면/칭호 계산용)이 준비됐는지 */
export function useRoomPacksReady(room: Room | null | undefined, enabled: boolean): boolean {
  const [ready, setReady] = useState(false);
  const lang = useLang();
  const qKey = Object.values(room?.round_questions ?? {}).join(',');
  const packId = room?.pack_id;
  const has = !!room;
  useEffect(() => {
    if (!enabled || !has) { setReady(false); return; }
    let alive = true;
    void loadPacksFor(packId ? [packId] : [], qKey ? qKey.split(',') : [], lang)
      .catch(() => {})
      .then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, [enabled, packId, qKey, has, lang]);
  return ready;
}

export { subscribePacks };

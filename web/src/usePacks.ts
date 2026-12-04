import { useEffect, useState } from 'react';
import { useLang } from './i18n';
import { getPackSync, loadPack, loadPacksFor, packOfId, subscribePacks } from './game/questions';
import type { Question, Room } from './game/types';

/** 팩 하나를 읽는다. 읽는 동안 null. packId 가 바뀌면 미리 읽어 둔다 */
export function usePack(packId: string | null | undefined): Question[] | null {
  const lang = useLang(); // 언어가 바뀌면 그 언어의 팩을 다시 읽는다
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!packId) return;
    let alive = true;
    void loadPack(packId, lang).then(() => { if (alive) setTick((t) => t + 1); }).catch(() => {});
    return () => { alive = false; };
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

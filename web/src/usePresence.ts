import { useEffect, useRef, useState } from 'react';
import { getApi } from './api';
import { offlineIds } from './game/logic';

/** 방금 들어온 사람은 접속 신호가 도착할 때까지 잠깐 접속 중으로 본다 (깜빡임 방지) */
export const PRESENCE_GRACE_MS = 5000;

/**
 * 방장 화면용: 접속 상태를 구독해 오프라인 참여자 id 집합을 돌려준다.
 * 첫 동기화 전(synced=false)에는 모두 접속 중으로 본다. epoch 가 바뀌면 구독을 다시 붙인다.
 */
export function useOfflinePlayers(
  code: string, playerIds: string[], ready: boolean, epoch: number,
): { offline: Set<string>; /** 접속 상태 첫 동기화가 끝났는지 */ synced: boolean } {
  const [online, setOnline] = useState<Set<string> | null>(null);
  const [, setTick] = useState(0);
  const seenAt = useRef(new Map<string, number>());
  const initialised = useRef(false);

  useEffect(() => {
    const stop = getApi().watchPresence(code, setOnline);
    return stop;
  }, [code, epoch]);

  // 처음 불러온 참여자는 유예 없이(0), 그 뒤에 새로 보인 참여자만 유예
  if (ready) {
    const now = Date.now();
    for (const id of playerIds) {
      if (!seenAt.current.has(id)) seenAt.current.set(id, initialised.current ? now : 0);
    }
    initialised.current = true;
  }

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const now = Date.now();
  const effective = online
    ? new Set([...online, ...playerIds.filter((id) => now - (seenAt.current.get(id) ?? 0) < PRESENCE_GRACE_MS)])
    : null;
  return { offline: offlineIds(playerIds, effective), synced: online !== null };
}

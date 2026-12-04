import { useEffect, useRef, useState } from 'react';
import { getApi } from './api';
import { offlineIds } from './game/logic';
import { hostAwayMs, isHostAway } from './hostAway';

/** 방금 들어온 사람은 접속 신호가 도착할 때까지 잠깐 접속 중으로 본다 (깜빡임 방지) */
export const PRESENCE_GRACE_MS = 5000;

/**
 * 접속 상태를 구독해 오프라인 참여자 id 집합을 돌려준다.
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

/**
 * 방장이 자리를 비웠는지 (오프라인이 된 지 오래됐는지). 접속 상태가 1초마다 다시 그려지므로(useOfflinePlayers) 시간 경과도 거기에 맞춰 갱신된다.
 * 참여자 화면의 "진행 맡기" 버튼 표시 조건. 서버(take_over_host)가 한 번 더 확인한다.
 */
export function useHostAway(
  room: { host_id: string; host_seen_at?: string | null } | null | undefined,
  offline: ReadonlySet<string>,
  synced: boolean,
): boolean {
  const since = useRef<number | null>(null);
  const hostOffline = !!room && offline.has(room.host_id);
  if (!hostOffline) since.current = null;
  else if (since.current === null) since.current = Date.now();
  return isHostAway({
    synced, hostOffline, offlineSince: since.current, hostSeenAt: room?.host_seen_at, now: Date.now(), awayMs: hostAwayMs(),
  });
}

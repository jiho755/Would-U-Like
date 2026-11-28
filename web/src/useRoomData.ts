import { useCallback, useEffect, useRef, useState } from 'react';
import { getApi } from './api';
import type { Answer, Player, Room } from './game/types';
import { roundKey } from './game/logic';

export interface RoomData {
  /** undefined: 불러오는 중, null: 방 없음 */
  room: Room | null | undefined;
  players: Player[];
  /** 현재 라운드의 답 (RLS가 허용한 것만) */
  answers: Answer[];
  myId: string | null;
  error: string | null;
  refresh: () => Promise<void>;
  /** 수동 새로고침 중 (버튼 비활성용) */
  refreshing: boolean;
  /** 수동 새로고침: 지금 바로 다시 읽고 구독도 다시 붙인다 */
  reload: () => Promise<void>;
  /** reload 할 때마다 올라간다. 다른 구독(접속 상태 등)을 다시 붙일 때 의존성으로 쓴다 */
  epoch: number;
}

const POLL_MS = 3000;

/** 방 상태를 구독하고(Realtime/BroadcastChannel) 주기적으로도 다시 읽는다 */
export function useRoomData(code: string): RoomData {
  const api = getApi();
  const [room, setRoom] = useState<Room | null | undefined>(undefined);
  const [players, setPlayers] = useState<Player[]>([]);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [myId, setMyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const seq = useRef(0);
  const skipEffectRefresh = useRef(false);

  const refresh = useCallback(async () => {
    const my = ++seq.current;
    try {
      const uid = await api.getUserId();
      const r = await api.getRoom(code);
      if (!r) {
        if (my === seq.current) { setMyId(uid); setRoom(null); }
        return;
      }
      const [ps, ans] = await Promise.all([
        api.listPlayers(code),
        r.status === 'lobby' ? Promise.resolve([] as Answer[]) : api.listAnswers(code, roundKey(r.target_index, r.q_index)),
      ]);
      if (my !== seq.current) return; // 더 최신 요청이 있음
      setMyId(uid);
      setRoom(r);
      setPlayers(ps);
      setAnswers(ans);
      setError(null);
    } catch (e) {
      if (my === seq.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [api, code]);

  const reload = useCallback(async () => {
    setRefreshing(true);
    skipEffectRefresh.current = true; // 아래에서 직접 읽으므로 effect 의 첫 읽기는 건너뛴다
    setEpoch((n) => n + 1); // 구독 effect 가 다시 돌면서 Realtime 구독을 새로 붙인다
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  useEffect(() => {
    if (skipEffectRefresh.current) skipEffectRefresh.current = false;
    else void refresh();
    const unsub = api.subscribe(code, () => void refresh());
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, [api, code, refresh, epoch]);

  return { room, players, answers, myId, error, refresh, refreshing, reload, epoch };
}

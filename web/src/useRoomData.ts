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
  const seq = useRef(0);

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

  useEffect(() => {
    void refresh();
    const unsub = api.subscribe(code, () => void refresh());
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => {
      unsub();
      clearInterval(timer);
    };
  }, [api, code, refresh]);

  return { room, players, answers, myId, error, refresh };
}

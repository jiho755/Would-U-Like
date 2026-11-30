import { useCallback, useEffect, useRef, useState } from 'react';
import { getApi } from './api';
import type { RoomEvent } from './api/GameApi';
import { createBatcher } from './debounce';
import type { Answer, Player, Room } from './game/types';
import { roomNeedsReread, roundAnswers, roundKey } from './game/logic';

export interface RoomData {
  /** undefined: 불러오는 중, null: 방 없음 */
  room: Room | null | undefined;
  players: Player[];
  /** 현재 라운드의 답 (RLS가 허용한 것만) */
  answers: Answer[];
  /** 마지막으로 전부 읽은 모든 라운드의 답 (RLS가 허용한 것만: 종료 화면의 칭호 계산용) */
  allAnswers: Answer[];
  myId: string | null;
  error: string | null;
  /** 지금 바로 전부 다시 읽는다 */
  refresh: () => Promise<void>;
  /** 수동 새로고침 중 (버튼 비활성용) */
  refreshing: boolean;
  /** 수동 새로고침: 지금 바로 다시 읽고 구독도 다시 붙인다 */
  reload: () => Promise<void>;
  /** reload 할 때마다 올라간다. 다른 구독(접속 상태 등)을 다시 붙일 때 의존성으로 쓴다 */
  epoch: number;
  /** 방장이 updateRoom/resetRoom 으로 받은 행을 구독을 기다리지 않고 바로 화면에 반영 */
  applyRoom: (room: Room) => void;
  /** 참여자가 제출 직후 내 답을 바로 화면에 반영 (현재 라운드 것만) */
  addLocalAnswer: (answer: Answer) => void;
}

/** 실시간이 정상일 때 / 아닐 때 안전망 폴링 간격 */
export const POLL_OK_MS = 8000;
export const POLL_FALLBACK_MS = 3000;
/** 짧은 시간 안에 몰린 다시 읽기 요청을 한 번으로 묶는 시간 */
export const BATCH_MS = 120;

type Part = 'all' | 'players' | 'answers';

/**
 * 방 상태를 구독하고(Realtime Broadcast + postgres_changes / BroadcastChannel) 안전망으로 가끔 다시 읽는다.
 * - 'room' 신호는 payload 를 바로 반영, 나머지는 해당 데이터만 (묶어서) 다시 읽는다.
 * - 폴링은 실시간이 정상이면 8초, 아니면 3초. 탭이 숨겨지면 멈추고 다시 보이면 즉시 1회 읽는다.
 */
export function useRoomData(code: string): RoomData {
  const api = getApi();
  // 이 탭이 방금 만들거나 바꾼 방이면 바로 그린다 (백그라운드 읽기가 곧 덮어쓴다). 방장 여부는 myId 가 정해진 뒤에만 판단한다.
  const [peeked] = useState(() => api.peekRoom?.(code));
  const [room, setRoom] = useState<Room | null | undefined>(peeked);
  const [players, setPlayers] = useState<Player[]>([]);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [allAnswers, setAllAnswers] = useState<Answer[]>([]);
  const [myId, setMyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [connected, setConnected] = useState(false);
  const seq = useRef({ all: 0, players: 0, answers: 0 });
  const roomRef = useRef<Room | null | undefined>(peeked);
  const roomVer = useRef(0); // 신호/낙관적 반영으로 방이 바뀔 때마다 +1
  const myIdRef = useRef<string | null>(null);
  const batcherRef = useRef<ReturnType<typeof createBatcher<Part>> | null>(null);
  const skipEffectRefresh = useRef(false);

  const commitRoom = (r: Room | null) => {
    roomVer.current++;
    roomRef.current = r;
    setRoom(r);
  };

  /** 전부 다시 읽기: 왕복 1회 (방, 참여자, 전체 답을 동시에), 현재 라운드 답은 클라이언트에서 거른다 */
  const refresh = useCallback(async () => {
    const s = seq.current;
    const my = ++s.all;
    s.players++;
    s.answers++;
    const ver = roomVer.current;
    try {
      const uid = await api.getUserId();
      const [r, ps, all] = await Promise.all([api.getRoom(code), api.listPlayers(code), api.listAllAnswers(code)]);
      if (my !== s.all) return; // 더 최신 요청이 있음
      if (ver !== roomVer.current) { batcherRef.current?.add('all'); return; } // 읽는 사이 더 새 방 신호가 왔다
      myIdRef.current = uid;
      setMyId(uid);
      if (!r) { commitRoom(null); return; }
      commitRoom(r);
      setPlayers(ps);
      setAllAnswers(all);
      setAnswers(roundAnswers(all, roundKey(r.target_index, r.q_index)));
      setError(null);
    } catch (e) {
      if (my === s.all) setError(e instanceof Error ? e.message : String(e));
    }
  }, [api, code]);

  const refreshPlayers = useCallback(async () => {
    const my = ++seq.current.players;
    try {
      const ps = await api.listPlayers(code);
      if (my === seq.current.players) setPlayers(ps);
    } catch (e) {
      if (my === seq.current.players) setError(e instanceof Error ? e.message : String(e));
    }
  }, [api, code]);

  const refreshAnswers = useCallback(async () => {
    const my = ++seq.current.answers;
    const r = roomRef.current;
    if (!r) return;
    const key = roundKey(r.target_index, r.q_index);
    try {
      const list = await api.listAnswers(code, key);
      if (my !== seq.current.answers) return;
      const cur = roomRef.current;
      if (cur && roundKey(cur.target_index, cur.q_index) !== key) return; // 읽는 사이 라운드가 바뀜
      setAnswers(roundAnswers(list, key));
    } catch (e) {
      if (my === seq.current.answers) setError(e instanceof Error ? e.message : String(e));
    }
  }, [api, code]);

  const applyRoom = useCallback((next: Room) => {
    const prev = roomRef.current;
    if (prev === undefined) { batcherRef.current?.add('all'); return; } // 첫 읽기 전: 전부 읽어야 화면을 그릴 수 있다
    if (prev && prev.host_id !== next.host_id) return; // 방장이 다른 신호는 무시 (남이 보낸 가짜 신호 방지)
    const roundChanged = !prev || roundKey(prev.target_index, prev.q_index) !== roundKey(next.target_index, next.q_index);
    commitRoom(next);
    if (roundChanged) setAnswers([]);
    // 단계/라운드가 바뀌면 답·점수가 달라지므로 백그라운드로 다시 읽는다
    if (roomNeedsReread(prev ?? null, next)) batcherRef.current?.add('all');
  }, []);

  const addLocalAnswer = useCallback((a: Answer) => {
    const r = roomRef.current;
    if (!r || a.round_key !== roundKey(r.target_index, r.q_index)) return;
    setAnswers((prev) => (prev.some((x) => x.player_id === a.player_id) ? prev : [...prev, a]));
  }, []);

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

  // 구독 + 신호 처리
  useEffect(() => {
    const batcher = createBatcher<Part>((parts) => {
      if (parts.has('all')) void refresh();
      else {
        if (parts.has('players')) void refreshPlayers();
        if (parts.has('answers')) void refreshAnswers();
      }
    }, BATCH_MS);
    batcherRef.current = batcher;
    if (skipEffectRefresh.current) skipEffectRefresh.current = false;
    else void refresh();
    const onEvent = (ev: RoomEvent) => {
      if (ev.kind === 'room') applyRoom(ev.room);
      else if (ev.kind === 'closed') {
        // 닫힘 신호는 누구나 보낼 수 있으니 서버에서 방이 정말 없어졌는지 확인하고 반영한다.
        // (방장은 삭제를 마친 뒤에 신호를 보낸다)
        void (async () => {
          try {
            const r = await api.getRoom(code);
            if (!r) commitRoom(null);
          } catch { /* 확인 실패면 그대로 둔다: 안전망 폴링이 이어서 본다 */ }
        })();
      } else if (ev.kind === 'players') batcher.add('players');
      else if (ev.kind === 'answers') {
        // 남의 답은 방장만 볼 수 있다. 참여자는 공개 신호('room')가 올 때 한꺼번에 읽는다.
        const r = roomRef.current;
        if (r && myIdRef.current === r.host_id) batcher.add('answers');
      } else batcher.add('all');
    };
    const unsub = api.subscribe(code, onEvent, setConnected);
    return () => {
      unsub();
      batcher.cancel();
      batcherRef.current = null;
      setConnected(false);
    };
  }, [api, code, refresh, refreshPlayers, refreshAnswers, applyRoom, epoch]);

  // 안전망 폴링 (탭이 숨겨지면 멈춘다)
  useEffect(() => {
    const ms = connected ? POLL_OK_MS : POLL_FALLBACK_MS;
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => { if (timer === undefined) timer = setInterval(() => void refresh(), ms); };
    const stop = () => { if (timer !== undefined) clearInterval(timer); timer = undefined; };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop();
      else { void refresh(); start(); }
    };
    if (document.visibilityState !== 'hidden') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh, connected, epoch]);

  return { room, players, answers, allAnswers, myId, error, refresh, refreshing, reload, epoch, applyRoom, addLocalAnswer };
}

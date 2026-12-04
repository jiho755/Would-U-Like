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
  /** 현재 라운드의 답 (RLS가 허용한 것만: 공개 전에는 내 답뿐, 방장도 마찬가지) */
  answers: Answer[];
  /** 현재 라운드에 답을 낸 참여자 id (서버 round_submissions: 선택지는 없다). 제출 n/m 과 공개 조건에 쓴다 */
  submitted: string[];
  /** 마지막으로 전부 읽은 모든 라운드의 답 (RLS가 허용한 것만: 종료 화면의 칭호 계산용) */
  allAnswers: Answer[];
  myId: string | null;
  error: string | null;
  /** 첫 전체 읽기가 끝났다 (참여자 여부 등을 믿을 수 있다) */
  loaded: boolean;
  /** 지금 바로 전부 다시 읽는다 */
  refresh: () => Promise<void>;
  /** 수동 새로고침 중 (버튼 비활성용) */
  refreshing: boolean;
  /** 수동 새로고침: 지금 바로 다시 읽고 구독도 다시 붙인다 */
  reload: () => Promise<void>;
  /** reload 할 때마다 올라간다. 다른 구독(접속 상태 등)을 다시 붙일 때 의존성으로 쓴다 */
  epoch: number;
  /** 방장(또는 새 방장)이 updateRoom/resetRoom/takeOverHost 로 받은 행을 구독을 기다리지 않고 바로 화면에 반영 */
  applyRoom: (room: Room) => void;
  /** 참여자가 제출 직후 내 답을 바로 화면에 반영 (현재 라운드 것만) */
  addLocalAnswer: (answer: Answer) => void;
  /** 낙관적으로 넣은 내 답을 되돌린다 (제출 실패) */
  removeLocalAnswer: (playerId: string, roundKey: string) => void;
  /** 내 입장을 바로 화면에 반영 (내 id 도 이때 알게 된다) */
  addLocalPlayer: (player: Player) => void;
  /**
   * 방장의 낙관적 변경을 서버를 기다리지 않고 바로 반영한다. 진행 중인 읽기는 버려진다.
   * room: 새 방 행 / players: 참여자 목록 변환 / clearAnswers: 답을 비운다 (한 판 더)
   */
  applyLocal: (opts: { room?: Room; players?: (prev: Player[]) => Player[]; clearAnswers?: boolean }) => void;
  /**
   * 서버에 쓰는 동안 읽기 결과가 낙관적 화면을 덮어쓰지 않게 막는다. 반환 함수를 부르면 해제하고,
   * 그동안 막힌 읽기가 있었으면 다시 읽는다.
   */
  holdReads: () => () => void;
  /** 잠깐 뒤(묶어서) 전부 다시 읽는다 */
  refreshSoon: () => void;
}

/** 두 방 행이 화면상 같은지 (updated_at 같은 서버 메타는 무시) */
export function sameRoom(a: Room, b: Room): boolean {
  const rq = (r: Room) => JSON.stringify(Object.entries(r.round_questions ?? {}).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
  return (
    a.code === b.code && a.host_id === b.host_id && a.status === b.status && a.pack_id === b.pack_id &&
    a.per_target === b.per_target && a.level === b.level && a.target_index === b.target_index && a.q_index === b.q_index &&
    a.question_id === b.question_id && (a.result_id ?? null) === (b.result_id ?? null) &&
    (a.host_seen_at ?? null) === (b.host_seen_at ?? null) && (a.display_key ?? null) === (b.display_key ?? null) &&
    a.target_order.length === b.target_order.length && a.target_order.every((id, i) => id === b.target_order[i]) &&
    rq(a) === rq(b)
  );
}

/** 실시간이 정상일 때 / 아닐 때 안전망 폴링 간격 */
export const POLL_OK_MS = 8000;
export const POLL_FALLBACK_MS = 3000;
/** 짧은 시간 안에 몰린 다시 읽기 요청을 한 번으로 묶는 시간 */
export const BATCH_MS = 120;
/** 이 탭이 방금(홈 확인/방 만들기) 읽은 방이면 이 시간 안에는 그대로 첫 화면에 쓴다 */
export const PEEK_MAX_AGE_MS = 8000;

type Part = 'all' | 'players' | 'subs';

/**
 * 방 상태를 구독하고(Realtime Broadcast + postgres_changes / BroadcastChannel) 안전망으로 가끔 다시 읽는다.
 * - 'room' 신호는 payload 를 바로 반영, 나머지는 해당 데이터만 (묶어서) 다시 읽는다.
 * - 폴링은 실시간이 정상이면 8초, 아니면 3초. 탭이 숨겨지면 멈추고 다시 보이면 즉시 1회 읽는다.
 */
export function useRoomData(code: string): RoomData {
  const api = getApi();
  // 이 탭이 방금 만들거나 바꾼 방이면 바로 그린다 (백그라운드 읽기가 곧 덮어쓴다). 방장 여부는 myId 가 정해진 뒤에만 판단한다.
  const [peeked] = useState(() => api.peekRoom?.(code, PEEK_MAX_AGE_MS));
  const [room, setRoom] = useState<Room | null | undefined>(peeked);
  const [players, setPlayers] = useState<Player[]>([]);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [allAnswers, setAllAnswers] = useState<Answer[]>([]);
  const [submitted, setSubmitted] = useState<string[]>([]);
  const [myId, setMyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [connected, setConnected] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const holds = useRef(0); // 낙관적 쓰기가 진행 중인 수
  const dirty = useRef(false); // 막혔거나 버려진 읽기가 있어 풀리면 다시 읽어야 함
  const reading = useRef(0); // 진행 중인 읽기 수
  const seq = useRef({ all: 0, players: 0, answers: 0, subs: 0 });
  const roomRef = useRef<Room | null | undefined>(peeked);
  const roomVer = useRef(0); // 신호/낙관적 반영으로 방이 바뀔 때마다 +1
  const myIdRef = useRef<string | null>(null);
  const batcherRef = useRef<ReturnType<typeof createBatcher<Part>> | null>(null);
  const skipEffectRefresh = useRef(false);

  const commitRoom = (r: Room | null) => {
    const prev = roomRef.current;
    if (r && prev && sameRoom(prev, r)) return; // 같은 내용이면 다시 그리지 않는다 (내 쓰기의 되돌아온 신호 등)
    roomVer.current++;
    roomRef.current = r;
    setRoom(r);
  };

  /** 진행 중인 읽기를 버리게 한다 (이미 시작된 읽기가 더 낡은 값으로 덮어쓰지 못하게) */
  const invalidateReads = () => {
    const s = seq.current;
    s.all++; s.players++; s.answers++; s.subs++;
    if (reading.current > 0) dirty.current = true;
  };
  /** 낙관적 쓰기 중이면 읽기 결과를 반영하지 않고 나중에 다시 읽도록 표시 */
  const blocked = () => {
    if (holds.current === 0) return false;
    dirty.current = true;
    return true;
  };

  /** 전부 다시 읽기: 왕복 1회 (방, 참여자, 전체 답을 동시에), 현재 라운드 답은 클라이언트에서 거른다 */
  const refresh = useCallback(async () => {
    const s = seq.current;
    const my = ++s.all;
    s.players++;
    s.answers++;
    s.subs++;
    const ver = roomVer.current;
    reading.current++;
    try {
      // 읽기들은 안에서 같은 로그인 Promise 를 기다리므로 id 와 함께 동시에 보낸다
      // 제출 현황은 멤버만 읽을 수 있다 (아직 입장 전이면 실패 → 빈 목록)
      const [uid, r, ps, all, subs] = await Promise.all([
        api.getUserId(), api.getRoom(code), api.listPlayers(code), api.listAllAnswers(code),
        api.roundSubmissions(code).catch(() => null),
      ]);
      if (my !== s.all) return; // 더 최신 요청이 있음
      if (blocked()) return; // 낙관적 쓰기 중: 풀리면 다시 읽는다
      if (ver !== roomVer.current) { batcherRef.current?.add('all'); return; } // 읽는 사이 더 새 방 신호가 왔다
      myIdRef.current = uid;
      setMyId(uid);
      if (!r) { commitRoom(null); return; }
      commitRoom(r);
      setPlayers(ps);
      setAllAnswers(all);
      const mine = roundAnswers(all, roundKey(r.target_index, r.q_index));
      setAnswers(mine);
      // 서버 목록이 우선. 못 읽었으면(입장 전/일시 오류) 내가 볼 수 있는 답으로 대신한다
      setSubmitted(subs ?? mine.map((a) => a.player_id));
      setLoaded(true);
      setError(null);
    } catch (e) {
      if (my === s.all) setError(e instanceof Error ? e.message : String(e));
    } finally {
      reading.current--;
    }
  }, [api, code]);

  const refreshPlayers = useCallback(async () => {
    const my = ++seq.current.players;
    reading.current++;
    try {
      const ps = await api.listPlayers(code);
      if (my !== seq.current.players || blocked()) return;
      setPlayers(ps);
    } catch (e) {
      if (my === seq.current.players) setError(e instanceof Error ? e.message : String(e));
    } finally {
      reading.current--;
    }
  }, [api, code]);

  /** 제출 현황만 다시 읽는다 ('answer' 신호가 올 때마다, 묶어서) */
  const refreshSubs = useCallback(async () => {
    const my = ++seq.current.subs;
    const r = roomRef.current;
    if (!r) return;
    const key = roundKey(r.target_index, r.q_index);
    reading.current++;
    try {
      const list = await api.roundSubmissions(code);
      if (my !== seq.current.subs) return;
      const cur = roomRef.current;
      if (cur && roundKey(cur.target_index, cur.q_index) !== key) return; // 읽는 사이 라운드가 바뀜
      if (blocked()) return;
      setSubmitted(list);
    } catch { /* 입장 전이거나 일시 오류: 안전망 폴링이 이어서 본다 */ } finally {
      reading.current--;
    }
  }, [api, code]);

  const applyRoom = useCallback((next: Room) => {
    const prev = roomRef.current;
    if (prev === undefined) { batcherRef.current?.add('all'); return; } // 첫 읽기 전: 전부 읽어야 화면을 그릴 수 있다
    // 방장이 바뀐 신호는 그대로 믿지 않고 서버에서 다시 읽는다 (남이 보낸 가짜 신호 방지). 방장 넘기기는 이 읽기로 반영된다.
    // (내가 직접 받은 응답이라 믿을 수 있는 경우(takeOverHost/transferHost)는 applyLocal 로 반영한다)
    if (prev && prev.host_id !== next.host_id) { batcherRef.current?.add('all'); return; }
    // 공용 채널의 방 신호에는 TV 열쇠가 없다: 이미 알고 있는 값을 유지한다
    if (prev && next.display_key === undefined && prev.display_key !== undefined) next = { ...next, display_key: prev.display_key };
    const roundChanged = !prev || roundKey(prev.target_index, prev.q_index) !== roundKey(next.target_index, next.q_index);
    commitRoom(next);
    if (roundChanged) { setAnswers([]); setSubmitted([]); }
    // 단계/라운드가 바뀌면 답·점수가 달라지므로 백그라운드로 다시 읽는다
    if (roomNeedsReread(prev ?? null, next)) batcherRef.current?.add('all');
  }, []);

  const addLocalAnswer = useCallback((a: Answer) => {
    const r = roomRef.current;
    if (!r || a.round_key !== roundKey(r.target_index, r.q_index)) return;
    invalidateReads();
    setAnswers((prev) => (prev.some((x) => x.player_id === a.player_id) ? prev : [...prev, a]));
    setSubmitted((prev) => (prev.includes(a.player_id) ? prev : [...prev, a.player_id]));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const removeLocalAnswer = useCallback((playerId: string, key: string) => {
    invalidateReads();
    setAnswers((prev) => prev.filter((x) => !(x.player_id === playerId && x.round_key === key)));
    setSubmitted((prev) => prev.filter((id) => id !== playerId));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const addLocalPlayer = useCallback((p: Player) => {
    invalidateReads();
    myIdRef.current = p.id;
    setMyId(p.id);
    setPlayers((prev) => (prev.some((x) => x.id === p.id) ? prev.map((x) => (x.id === p.id ? p : x)) : [...prev, p]));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const applyLocal = useCallback((opts: { room?: Room; players?: (prev: Player[]) => Player[]; clearAnswers?: boolean }) => {
    invalidateReads();
    const { room: next, players: fn, clearAnswers } = opts;
    if (next) {
      const prev = roomRef.current;
      const roundChanged = !prev || roundKey(prev.target_index, prev.q_index) !== roundKey(next.target_index, next.q_index);
      commitRoom(next);
      if (roundChanged) { setAnswers([]); setSubmitted([]); }
    }
    if (fn) setPlayers(fn);
    if (clearAnswers) { setAnswers([]); setAllAnswers([]); setSubmitted([]); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const holdReads = useCallback(() => {
    holds.current++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      holds.current--;
      if (holds.current === 0 && dirty.current) {
        dirty.current = false;
        batcherRef.current?.add('all');
      }
    };
  }, []);

  const refreshSoon = useCallback(() => { batcherRef.current?.add('all'); }, []);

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
        if (parts.has('subs')) void refreshSubs();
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
        // 남의 선택지는 공개 전에 아무도(방장도) 못 본다: 누가 냈는지(제출 현황)만 읽는다. 선택지는 공개 신호('room')가 올 때 한꺼번에.
        const r = roomRef.current;
        if (r && r.status === 'choosing') batcher.add('subs');
      } else batcher.add('all');
    };
    const unsub = api.subscribe(code, onEvent, setConnected);
    return () => {
      unsub();
      batcher.cancel();
      batcherRef.current = null;
      setConnected(false);
    };
  }, [api, code, refresh, refreshPlayers, refreshSubs, applyRoom, epoch]);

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

  return {
    room, players, answers, submitted, allAnswers, myId, error, loaded, refresh, refreshing, reload, epoch,
    applyRoom, addLocalAnswer, removeLocalAnswer, addLocalPlayer, applyLocal, holdReads, refreshSoon,
  };
}

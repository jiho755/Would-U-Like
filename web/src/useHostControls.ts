import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getApi } from './api';
import { forgetRoom, usedKey } from './ConfirmHome';
import { t } from './i18n';
import {
  nextPosition, pickQuestion, planReset, roundKey, skipTargetPatch, startGamePatch, submissionState, withRoundQuestion,
  type SubmissionState,
} from './game/logic';
import { loadPack } from './game/questions';
import type { Player, Room, RoomPatch } from './game/types';
import { hostHeartbeatMs } from './hostAway';
import type { RoomData } from './useRoomData';

const loadUsed = (code: string): string[] => {
  try { return JSON.parse(localStorage.getItem(usedKey(code)) ?? '[]') as string[]; } catch { return []; }
};
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 방장 동작 하나의 계획: 화면에 바로 반영할 변경(patch/players/clearAnswers)과 서버에 보낼 일 */
interface Plan {
  patch?: RoomPatch;
  players?: (prev: Player[]) => Player[];
  clearAnswers?: boolean;
  send: () => Promise<Room | void>;
  /** 서버 쓰기가 실패해 되돌릴 때 화면 밖의 부수 효과(localStorage, 연출)를 되돌린다 */
  undo?: () => void;
}

export interface HostControls {
  actionError: string | null;
  setActionError: (e: string | null) => void;
  /** 방 닫기/넘기기/맡기 같은 서버 호출이 진행 중 */
  busy: boolean;
  /** 방 닫기를 내가 눌렀다 (닫힘 화면 대신 홈으로 가야 한다) */
  closingByMe: React.MutableRefObject<boolean>;
  /** 선택 중 경과 시간(초): "안 낸 사람 빼고 공개" 대기용 */
  elapsed: number;
  /** 제출 현황 (round_submissions 기준) */
  sub: SubmissionState;
  update: (patch: RoomPatch, name?: string) => Promise<void>;
  startGame: () => Promise<void>;
  showQuestion: () => Promise<void>;
  reveal: () => Promise<void> | undefined;
  toTalk: () => Promise<void>;
  next: () => Promise<void>;
  skipTarget: () => Promise<void>;
  playAgain: () => Promise<void>;
  kick: (id: string) => Promise<void>;
  closeRoom: () => Promise<void>;
  /** 방장 폰이 아직 서버에 못 보낸 진행 동작이 모두 끝나면 이행되는 Promise (내 답 제출은 "질문 보기"가 서버에 닿은 뒤에 보내야 한다) */
  flush: () => Promise<void>;
  /** 진행 넘기기 (방장 → 참여자). 성공하면 true */
  transfer: (playerId: string) => Promise<boolean>;
  /** 진행 맡기 (방장이 자리를 비웠을 때 참여자가). 성공하면 true */
  takeOver: () => Promise<boolean>;
}

/**
 * 방장 폰의 진행 동작 전부 (예전 Host.tsx 의 로직을 그대로 옮겼다).
 * - 낙관적 실행(act): 화면에 바로 반영하고 서버에는 눌린 순서대로 뒤에서 보낸다. 실패하면 서버 상태를 다시 읽어 되돌리고 오류를 보여준다.
 * - 같은 동작 연타 방지(inflight) / 실패 뒤 낡은 동작 폐기(queueGen)
 * 방장이 아니어도(room 이 있는 한) 훅은 항상 부른다 (훅 순서 때문). 방장이 아니면 동작을 부르지 않는다.
 * onRevealStart/onRevealUndo: 공개 연출(서스펜스) 시작/되돌리기.
 */
export function useHostControls(o: {
  code: string;
  room: Room | null | undefined;
  players: Player[];
  submitted: string[];
  offline: ReadonlySet<string>;
  /** 접속 상태 첫 동기화가 끝났다 */
  synced: boolean;
  data: Pick<RoomData, 'applyRoom' | 'applyLocal' | 'holdReads' | 'refresh' | 'refreshSoon'>;
  onRevealStart: () => void;
  onRevealUndo: () => void;
}): HostControls {
  const { code, room, players, submitted, offline, synced, data, onRevealStart, onRevealUndo } = o;
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const closingByMe = useRef(false);
  const inflight = useRef(new Set<string>()); // 같은 동작 연타 방지 (서버 응답이 올 때까지)
  const sendQueue = useRef<Promise<void>>(Promise.resolve()); // 서버에는 누른 순서대로 보낸다
  const queueGen = useRef(0); // 실패하면 올라가서, 그 뒤에 쌓인(낡은 화면 기준의) 동작은 보내지 않는다
  const pendingActs = useRef(0);

  const status = room?.status;
  const key = room ? roundKey(room.target_index, room.q_index) : '';
  useEffect(() => {
    if (status !== 'choosing') return;
    setElapsed(0);
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, [status, key]);

  const playerIds = players.map((p) => p.id);
  const targetId = room?.target_order[room.target_index] ?? '';
  const sub = submissionState(targetId, playerIds, offline, submitted);

  /**
   * 낙관적 실행: 계획을 화면에 바로 반영하고(applyLocal → roomVer 가 올라간다) 서버에는 뒤에서 보낸다.
   * 실패하면 서버 상태를 다시 읽어 되돌리고 오류 문구를 보여준다. guard=true 면 같은 name 의 동작은 끝날 때까지 한 번만.
   */
  const act = async (name: string, build: () => Plan | Promise<Plan>, guard = true): Promise<void> => {
    if (guard && inflight.current.has(name)) return;
    if (guard) inflight.current.add(name);
    const free = () => { if (guard) inflight.current.delete(name); };
    setActionError(null);
    let plan: Plan;
    try {
      const b = build();
      plan = b instanceof Promise ? await b : b;
    } catch (e) {
      free();
      setActionError(errText(e));
      return;
    }
    const gen = queueGen.current;
    const release = data.holdReads(); // 서버에 닿기 전의 읽기 결과가 낙관적 화면을 덮지 않게
    pendingActs.current++;
    data.applyLocal({ room: plan.patch && room ? { ...room, ...plan.patch } : undefined, players: plan.players, clearAnswers: plan.clearAnswers });
    sendQueue.current = sendQueue.current.then(async () => {
      if (gen !== queueGen.current) { pendingActs.current--; free(); release(); return; }
      try {
        const r = await plan.send();
        pendingActs.current--;
        if (r && pendingActs.current === 0) data.applyRoom(r); // 마지막 동작이면 서버가 돌려준 행으로 맞춘다 (같은 내용이면 다시 그리지 않는다)
        free();
        release();
        data.refreshSoon(); // 점수/참여자/답은 백그라운드로 한 번 더 확인
      } catch (e) {
        queueGen.current++;
        pendingActs.current--;
        plan.undo?.();
        setActionError(errText(e));
        free();
        release();
        void data.refresh(); // 서버 상태로 되돌린다
      }
    });
  };

  /** name 을 주면 같은 동작 연타를 막는다 (설정 셀렉트처럼 연속 변경이 자연스러운 것은 이름 없이) */
  const update = (patch: RoomPatch, name?: string) =>
    act(name ?? 'update', () => ({ patch, send: () => getApi().updateRoom(code, patch) }), name !== undefined);

  /** 질문을 뽑아 choosing 으로 (이 방에서 안 나온 질문 우선, 다 쓰면 처음부터) */
  const choosingPlan = async (targetIndex: number, qIndex: number, r: Room): Promise<Plan> => {
    const prevUsed = localStorage.getItem(usedKey(code));
    // 진행을 넘겨받은 폰에는 지난 기록이 없으므로 방에 기록된 질문(round_questions)도 쓴 질문으로 본다
    const used = [...new Set([...loadUsed(code), ...Object.values(r.round_questions ?? {})])];
    const opts = { pack: r.pack_id, level: r.level };
    const pool = await loadPack(r.pack_id);
    const q = pickQuestion(pool, { ...opts, usedIds: used }) ?? pickQuestion(pool, { ...opts, usedIds: [] });
    if (!q) throw new Error(t('err.noQuestion'));
    localStorage.setItem(usedKey(code), JSON.stringify([...used, q.id]));
    // 질문 id 와 라운드별 기록(명장면용)을 한 번에 쓴다
    const patch: RoomPatch = {
      status: 'choosing', target_index: targetIndex, q_index: qIndex, question_id: q.id,
      round_questions: withRoundQuestion(r.round_questions, targetIndex, qIndex, q.id),
    };
    return {
      patch,
      send: () => getApi().updateRoom(code, patch),
      undo: () => { if (prevUsed === null) localStorage.removeItem(usedKey(code)); else localStorage.setItem(usedKey(code), prevUsed); },
    };
  };

  const startGame = () => update(startGamePatch(playerIds), 'start');

  const showQuestion = () => act('show-question', () => choosingPlan(room!.target_index, 0, room!));

  const reveal = () => {
    if (!room || inflight.current.has('reveal')) return;
    // 공개 버튼은 대상자가 낸 뒤에만 보인다. 서버가 한 번 더 확인한다 (대상자 답이 없으면 거절).
    // 방장도 공개 전에는 남의 답을 못 보므로 제출 현황(round_submissions)으로 판단한다.
    if (!sub.targetDone) { setActionError(t('err.targetNotSubmitted')); return; }
    // 연출: 드럼롤 + 카드 흔들림 (모션 줄이기면 뜸 없이 바로). 데이터는 기다리지 않고 바로 공개 화면으로.
    // 점수는 서버(reveal_round)가 모든 라운드의 답으로 계산해 돌려준다 → 낙관적 점수는 없다.
    onRevealStart();
    return act('reveal', () => ({
      patch: { status: 'reveal' },
      send: () => getApi().revealRound(code, key), // 서버 한 번: 점수 저장 + 공개
      undo: onRevealUndo,
    }));
  };

  const toTalk = () => update({ status: 'talk' }, 'talk');

  const next = () =>
    act('next', async () => {
      const r = room!;
      const n = nextPosition({ targetIndex: r.target_index, qIndex: r.q_index, perTarget: r.per_target, targetCount: r.target_order.length });
      if (n.status === 'choosing') return choosingPlan(n.targetIndex, n.qIndex, r);
      const patch: RoomPatch = n.status === 'intro'
        ? { status: 'intro', target_index: n.targetIndex, q_index: 0, question_id: null }
        : { status: 'ended' };
      return { patch, send: () => getApi().updateRoom(code, patch) };
    });

  const skipTarget = () =>
    update(skipTargetPatch({ targetIndex: room!.target_index, targetCount: room!.target_order.length }), 'skip');

  /** 한 판 더: 접속 상태가 아직 동기화 전이면 아무도 지우지 않는다 (online=null) */
  const playAgain = () =>
    act('again', () => {
      const online = synced ? new Set(playerIds.filter((id) => !offline.has(id))) : null;
      const plan = planReset(playerIds, online);
      const gone = new Set(plan.removeIds);
      return {
        patch: plan.roomPatch,
        players: (prev) => prev.filter((p) => !gone.has(p.id)).map((p) => ({ ...p, score: 0 })),
        clearAnswers: true,
        send: () => getApi().resetRoom(code, online),
      };
    });

  const kick = (id: string) =>
    act(`kick:${id}`, () => ({
      players: (prev) => prev.filter((p) => p.id !== id),
      send: async () => { await getApi().removePlayer(code, id); },
    }));

  const closeRoom = async () => {
    setBusy(true);
    setActionError(null);
    closingByMe.current = true;
    try {
      await getApi().closeRoom(code);
      forgetRoom(code);
      nav('/');
    } catch (e) {
      closingByMe.current = false;
      setActionError(errText(e));
      setBusy(false);
    }
  };

  /** 서버가 새 방장 행을 돌려주면 바로 화면에 반영한다 (내가 직접 받은 응답이라 믿을 수 있다) */
  const handOff = async (call: () => Promise<Room>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setActionError(null);
    const release = data.holdReads();
    try {
      const r = await call();
      data.applyLocal({ room: r });
      data.refreshSoon();
      return true;
    } catch (e) {
      setActionError(errText(e));
      return false;
    } finally {
      setBusy(false);
      release();
    }
  };
  const transfer = (playerId: string) => handOff(() => getApi().transferHost(code, playerId));
  const takeOver = () => handOff(() => getApi().takeOverHost(code));

  return { actionError, setActionError, busy, closingByMe, elapsed, sub, update, startGame, showQuestion, reveal, toTalk, next, skipTarget, playAgain, kick, closeRoom, transfer, takeOver, flush: () => sendQueue.current };
}

/** 방장 폰이 열려 있는 동안 15초마다 "여기 있어요" 신호 (서버 host_seen_at). 방장이 아니면 아무것도 안 한다 */
export function useHostHeartbeat(code: string, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const beat = () => { void getApi().hostHeartbeat(code); };
    beat();
    const t = setInterval(beat, hostHeartbeatMs());
    return () => clearInterval(t);
  }, [code, enabled]);
}

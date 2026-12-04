import { t } from '../i18n';
import type { Answer, Choice, Player, Question, Room, RoomPatch } from './types';

/** 헷갈리는 0/O/1/I 제외 */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 4;
/** 이 시간이 지나면 "안 낸 사람 빼고 공개" 버튼을 보여준다 */
export const REVEAL_WAIT_SEC = 60;
export const MIN_PLAYERS = 2;
export const RECOMMENDED_PLAYERS = 3;

type Rand = () => number;

export function generateRoomCode(rand: Rand = Math.random): string {
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[Math.floor(rand() * ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

export function normalizeRoomCode(input: string): string {
  return input.trim().toUpperCase();
}

/** DB check 제약(^[A-Z0-9]{4}$)과 우리 알파벳을 모두 만족하는지 */
export function isValidRoomCode(code: string): boolean {
  return (
    code.length === ROOM_CODE_LENGTH && [...code].every((c) => ROOM_CODE_ALPHABET.includes(c))
  );
}

export function shuffle<T>(items: readonly T[], rand: Rand = Math.random): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export const canStart = (playerCount: number) => playerCount >= MIN_PLAYERS;

export const roundKey = (targetIndex: number, qIndex: number) => `${targetIndex}-${qIndex}`;

/** 참여자 이름 검증: 앞뒤 공백 제거 + 안쪽 공백 하나로 합치기 후 1~10자 (대소문자는 그대로) */
export function cleanName(name: string): string | null {
  const n = name.trim().replace(/\s+/g, ' ');
  return n.length >= 1 && [...n].length <= 10 ? n : null;
}

/** 닉네임 중복 비교용 키: 공백 정리 + 소문자 (DB 유니크 인덱스 lower(regexp_replace(btrim(name), '\s+', ' ', 'g')) 와 같은 규칙) */
export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export const duplicateNameMessage = (): string => t('join.nameTaken');

/** 내(myId)가 아닌 다른 사람이 이미 같은 닉네임을 쓰는지 */
export function isNameTaken(name: string, players: { id: string; name: string }[], myId?: string | null): boolean {
  const key = normalizeName(name);
  if (!key) return false;
  return players.some((p) => p.id !== myId && normalizeName(p.name) === key);
}

/**
 * 질문 뽑기: 팩 일치 + 고른 수위와 같은 질문만 + 아직 안 나온 질문 중 무작위.
 * 안 나온 질문이 없으면(소진) null.
 */
export function pickQuestion(
  pool: readonly Question[],
  opts: { pack: string; level: number; usedIds: readonly string[] },
  rand: Rand = Math.random,
): Question | null {
  const used = new Set(opts.usedIds);
  const candidates = pool.filter(
    (q) => q.pack === opts.pack && q.level === opts.level && !used.has(q.id),
  );
  if (candidates.length === 0) return null;
  return candidates[Math.floor(rand() * candidates.length)];
}

/** 시작: 참여자 순서를 무작위로 섞고 첫 대상자 소개로 */
export function startGamePatch(playerIds: readonly string[], rand: Rand = Math.random): RoomPatch {
  return {
    status: 'intro',
    target_order: shuffle(playerIds, rand),
    target_index: 0,
    q_index: 0,
    question_id: null,
    round_questions: {},
  };
}

/** 이번 라운드의 질문을 기록한 round_questions 새 값 (기존 기록은 유지) */
export function withRoundQuestion(
  prev: Record<string, string> | null | undefined,
  targetIndex: number,
  qIndex: number,
  questionId: string,
): Record<string, string> {
  return { ...(prev ?? {}), [roundKey(targetIndex, qIndex)]: questionId };
}

export interface RoundResult {
  targetId: string;
  /** 대상자의 선택. 대상자가 안 냈으면 null (점수 계산 불가) */
  targetChoice: Choice | null;
  correct: string[];
  wrong: string[];
  /** 예측자 중 안 낸 사람 */
  missing: string[];
  /** 이번 라운드에서 얻는 점수 (맞힌 사람 +1) */
  deltas: Record<string, number>;
}

/** 점수 계산: 대상자와 같은 답을 낸 예측자 +1, 대상자는 점수 없음 */
export function scoreRound(
  targetId: string,
  playerIds: readonly string[],
  answers: readonly Pick<Answer, 'player_id' | 'choice'>[],
): RoundResult {
  const byPlayer = new Map<string, Choice>();
  for (const a of answers) byPlayer.set(a.player_id, a.choice);
  const targetChoice = byPlayer.get(targetId) ?? null;
  const correct: string[] = [];
  const wrong: string[] = [];
  const missing: string[] = [];
  const deltas: Record<string, number> = {};
  for (const id of playerIds) {
    deltas[id] = 0;
    if (id === targetId) continue;
    const c = byPlayer.get(id);
    if (!c) missing.push(id);
    else if (targetChoice && c === targetChoice) {
      correct.push(id);
      deltas[id] = 1;
    } else if (targetChoice) wrong.push(id);
  }
  return { targetId, targetChoice, correct, wrong, missing, deltas };
}

function parseRoundKey(key: string): [number, number] | null {
  const m = /^(\d+)-(\d+)$/.exec(key);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/**
 * 총점(절대값) 계산. upToRoundKey 이하(현재 라운드 포함)의 모든 라운드를 답 기록에서 다시 센다.
 * 저장된 점수에 더하지 않으므로 같은 공개를 여러 번 해도 결과가 같다 (멱등).
 * 대상자가 답을 안 낸 라운드는 0점, 미래 라운드의 답은 무시.
 */
export function totalScores(
  targetOrder: readonly string[],
  playerIds: readonly string[],
  answers: readonly Pick<Answer, 'round_key' | 'player_id' | 'choice'>[],
  upToRoundKey: string,
): Record<string, number> {
  const limit = parseRoundKey(upToRoundKey);
  const totals: Record<string, number> = {};
  for (const id of playerIds) totals[id] = 0;
  if (!limit) return totals;
  const byRound = new Map<string, Pick<Answer, 'player_id' | 'choice'>[]>();
  for (const a of answers) {
    const list = byRound.get(a.round_key);
    if (list) list.push(a);
    else byRound.set(a.round_key, [a]);
  }
  for (const [key, list] of byRound) {
    const pos = parseRoundKey(key);
    if (!pos) continue;
    const [t, q] = pos;
    if (t > limit[0] || (t === limit[0] && q > limit[1])) continue;
    const targetId = targetOrder[t];
    if (!targetId) continue;
    const { deltas } = scoreRound(targetId, playerIds, list);
    for (const id of playerIds) totals[id] += deltas[id] ?? 0;
  }
  return totals;
}

export function allSubmitted(
  playerIds: readonly string[],
  answers: readonly Pick<Answer, 'player_id'>[],
): boolean {
  const got = new Set(answers.map((a) => a.player_id));
  return playerIds.length > 0 && playerIds.every((id) => got.has(id));
}

/**
 * 접속 중이 아닌 참여자 id. online 이 null 이면(아직 첫 동기화 전) 모두 접속 중으로 본다.
 */
export function offlineIds(
  playerIds: readonly string[],
  online: ReadonlySet<string> | null,
): Set<string> {
  if (!online) return new Set();
  return new Set(playerIds.filter((id) => !online.has(id)));
}

/**
 * 제출 판정에서 기다려야 하는 사람: 오프라인 참여자는 빼되, 대상자는 오프라인이어도 반드시 포함.
 */
export function requiredSubmitters(
  targetId: string,
  playerIds: readonly string[],
  offline: ReadonlySet<string>,
): string[] {
  return playerIds.filter((id) => id === targetId || !offline.has(id));
}

/** 오프라인 참여자를 빼고 "모두 제출" 인지 (대상자는 반드시 제출). 점수 계산은 그대로. */
export function allSubmittedOnline(
  targetId: string,
  playerIds: readonly string[],
  offline: ReadonlySet<string>,
  answers: readonly Pick<Answer, 'player_id'>[],
): boolean {
  if (!playerIds.includes(targetId)) return false;
  return allSubmitted(requiredSubmitters(targetId, playerIds, offline), answers);
}

/**
 * 나간 대상자 건너뛰기: 다음 대상자 소개(target_index+1, q_index=0)로.
 * 마지막 대상자였으면 ended.
 */
export function skipTargetPatch(p: Pick<Position, 'targetIndex' | 'targetCount'>): RoomPatch {
  if (p.targetIndex + 1 < p.targetCount) {
    return { status: 'intro', target_index: p.targetIndex + 1, q_index: 0, question_id: null };
  }
  return { status: 'ended' };
}

export interface Position {
  targetIndex: number;
  qIndex: number;
  perTarget: number;
  targetCount: number;
}

/**
 * 다음 상태. 질문 뽑기는 호출한 쪽에서 (status가 'choosing'이면 새 질문이 필요).
 * - 대상자당 질문이 남았으면 q_index+1 후 choosing
 * - 아니면 다음 대상자 intro (q_index=0)
 * - 대상자를 다 돌았으면 ended
 */
export function nextPosition(p: Position): {
  status: 'intro' | 'choosing' | 'ended';
  targetIndex: number;
  qIndex: number;
} {
  if (p.qIndex + 1 < p.perTarget) {
    return { status: 'choosing', targetIndex: p.targetIndex, qIndex: p.qIndex + 1 };
  }
  if (p.targetIndex + 1 < p.targetCount) {
    return { status: 'intro', targetIndex: p.targetIndex + 1, qIndex: 0 };
  }
  return { status: 'ended', targetIndex: p.targetIndex, qIndex: p.qIndex };
}

export function ranking(players: readonly Player[]): { player: Player; rank: number }[] {
  const sorted = [...players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ko'));
  let prev = -1;
  let rank = 0;
  return sorted.map((player, i) => {
    if (player.score !== prev) {
      rank = i + 1;
      prev = player.score;
    }
    return { player, rank };
  });
}

/** 현재 라운드의 답만 걸러낸다 (RLS가 보여주는 것 중에서). 전체 답을 한 번에 읽은 뒤 클라이언트에서 쓴다. */
export function roundAnswers<T extends Pick<Answer, 'round_key'>>(all: readonly T[], key: string): T[] {
  return all.filter((a) => a.round_key === key);
}

/** "한 판 더": rooms 를 대기실로 되돌리는 값 (팩/수위/질문 수/방장은 그대로) */
export const RESET_ROOM_PATCH: RoomPatch = {
  status: 'lobby',
  target_order: [],
  target_index: 0,
  q_index: 0,
  question_id: null,
  round_questions: {},
  result_id: null,
};

export interface ResetPlan {
  /** 오프라인이라 정리할 참여자 */
  removeIds: string[];
  /** 남는 참여자 (점수 0으로) */
  keepIds: string[];
  roomPatch: RoomPatch;
}

/**
 * resetRoom 이 할 일을 계산한다. onlineIds 가 null(접속 상태 첫 동기화 전)이면 아무도 지우지 않는다.
 */
export function planReset(playerIds: readonly string[], onlineIds: ReadonlySet<string> | null): ResetPlan {
  const removeIds = onlineIds ? playerIds.filter((id) => !onlineIds.has(id)) : [];
  const gone = new Set(removeIds);
  return {
    removeIds,
    keepIds: playerIds.filter((id) => !gone.has(id)),
    roomPatch: { ...RESET_ROOM_PATCH, target_order: [], round_questions: {} },
  };
}

/** 방 상태 변화가 화면의 다른 데이터(답/참여자/점수)를 다시 읽어야 하는 변화인지 */
export function roomNeedsReread(prev: Pick<Room, 'status' | 'target_index' | 'q_index'> | null, next: Pick<Room, 'status' | 'target_index' | 'q_index'>): boolean {
  return !prev || prev.status !== next.status || prev.target_index !== next.target_index || prev.q_index !== next.q_index;
}

export interface SubmissionState {
  /** 기다려야 하는 사람 (오프라인은 빼되 대상자는 반드시) */
  required: Set<string>;
  /** 기다리는 중인 사람 (필수인데 아직 안 냄) */
  notSubmitted: string[];
  /** 오프라인이라 안 기다리는 미제출자 */
  goneNotSubmitted: string[];
  /** 필수 제출자 중 낸 수 */
  submittedRequired: number;
  /** 필수 제출자가 모두 냈다 (대상자 포함) */
  everyone: boolean;
  /** 대상자가 냈다 */
  targetDone: boolean;
}

/**
 * 제출 현황 계산. 제출한 사람 id 는 서버의 round_submissions 에서 온다 (선택지는 모른다).
 * 방장은 이제 공개 전에 남의 답을 못 보므로 "대상자가 냈는지"도 이 목록으로 판단한다.
 */
export function submissionState(
  targetId: string,
  playerIds: readonly string[],
  offline: ReadonlySet<string>,
  submittedIds: readonly string[],
): SubmissionState {
  const done = new Set(submittedIds);
  const required = new Set(requiredSubmitters(targetId, playerIds, offline));
  return {
    required,
    notSubmitted: playerIds.filter((id) => required.has(id) && !done.has(id)),
    goneNotSubmitted: playerIds.filter((id) => !required.has(id) && !done.has(id)),
    submittedRequired: [...required].filter((id) => done.has(id)).length,
    everyone: allSubmittedOnline(targetId, playerIds, offline, submittedIds.map((player_id) => ({ player_id }))),
    targetDone: done.has(targetId),
  };
}

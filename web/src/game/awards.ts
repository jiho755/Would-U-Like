import type { Answer, Choice, Player, Question, Room } from './types';
import { ranking, scoreRound } from './logic';
import { t, tIn, type Lang } from '../i18n';

export const winnerHeadline = (lang?: Lang): string => (lang ? tIn(lang, 'awards.winnerHeadline') : t('awards.winnerHeadline'));
export const noWinnerHeadline = (lang?: Lang): string => (lang ? tIn(lang, 'awards.noWinnerHeadline') : t('awards.noWinnerHeadline'));
export const coWinnerLabel = (lang?: Lang): string => (lang ? tIn(lang, 'awards.coWinner') : t('awards.coWinner'));

export interface PlayerAward {
  playerId: string;
  name: string;
  score: number;
  rank: number;
}

export interface Highlight {
  kind: 'fooled' | 'telepathy';
  label: string;
  roundKey: string;
  /** 그 라운드에 나온 질문 id (결과 스냅샷에서 다른 언어로 다시 읽을 때 쓴다) */
  questionId?: string;
  targetId: string;
  targetName: string;
  targetChoice: Choice;
  choiceText: string;
  a: string;
  b: string;
  /** 예측한 사람 수 / 맞힌 사람 수 */
  guessers: number;
  correctCount: number;
}

export interface Awards {
  /** 1등 (동점이면 모두). 점수가 모두 0이면 비어 있다 */
  winnerIds: string[];
  winnerNames: string[];
  isTie: boolean;
  headline: string;
  /** "공동 1등" 같은 보조 문구 (동점일 때만) */
  subline: string | null;
  /** 순위 순서 */
  players: PlayerAward[];
  highlights: Highlight[];
}

/** 명장면 라벨 (kind 로 현재 언어 또는 지정 언어) */
export const highlightLabel = (kind: Highlight['kind'], lang?: Lang): string =>
  lang ? tIn(lang, `awards.${kind}`) : t(`awards.${kind}`);

function parseKey(key: string): [number, number] | null {
  const m = /^(\d+)-(\d+)$/.exec(key);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/**
 * 결과 화면용 1등/명장면 계산. 순수 함수라서 방장과 참여자가 같은 입력이면 같은 결과가 나온다 (무작위 없음).
 * - 점수/순위는 players.score (ranking 과 동일), 명장면은 전체 답 기록에서 찾는다.
 * - roundQuestions 가 없거나 비어 있으면 명장면만 건너뛴다.
 */
export function computeAwards(
  room: Pick<Room, 'target_order' | 'round_questions'>,
  players: readonly Player[],
  allAnswers: readonly Pick<Answer, 'round_key' | 'player_id' | 'choice'>[],
  getQuestion: (id: string | null) => Question | null,
): Awards {
  const ranked = ranking(players);
  const playerIds = players.map((p) => p.id);
  const nameOf = new Map(players.map((p) => [p.id, p.name]));

  // ── 1등 ──
  const top = ranked.length > 0 ? ranked[0].player.score : 0;
  const winnerIds = top > 0 ? ranked.filter((r) => r.player.score === top).map((r) => r.player.id) : [];
  const winnerNames = winnerIds.map((id) => nameOf.get(id) ?? '');
  const isTie = winnerIds.length > 1;

  // ── 라운드별 정리 (라운드 순서대로) ──
  const byRound = new Map<string, Pick<Answer, 'player_id' | 'choice'>[]>();
  for (const a of allAnswers) {
    const list = byRound.get(a.round_key);
    if (list) list.push(a);
    else byRound.set(a.round_key, [a]);
  }
  const rounds = [...byRound.keys()]
    .map((key) => ({ key, pos: parseKey(key) }))
    .filter((r): r is { key: string; pos: [number, number] } => r.pos !== null)
    .sort((x, y) => x.pos[0] - y.pos[0] || x.pos[1] - y.pos[1]);

  interface Played { key: string; targetId: string; targetChoice: Choice; guessers: number; correctCount: number; fooled: boolean; allRight: boolean }
  const played: Played[] = [];

  for (const { key, pos } of rounds) {
    const list = byRound.get(key)!;
    const targetId = room.target_order[pos[0]];
    if (!targetId || !nameOf.has(targetId)) continue;
    const r = scoreRound(targetId, playerIds, list);
    if (!r.targetChoice) continue; // 대상자가 안 낸 라운드는 점수도 없다
    const guessers = r.correct.length + r.wrong.length;
    const fooled = guessers > 0 && r.correct.length === 0;
    const allRight = guessers > 0 && r.wrong.length === 0 && r.missing.length === 0;
    played.push({ key, targetId, targetChoice: r.targetChoice, guessers, correctCount: r.correct.length, fooled, allRight });
  }

  const awardsPlayers: PlayerAward[] = ranked.map(({ player, rank }) => ({
    playerId: player.id, name: player.name, score: player.score, rank,
  }));

  // ── 명장면 (최대 2개, 질문 기록이 있는 라운드만) ──
  const rq = room.round_questions ?? {};
  const toHighlight = (p: Played, kind: Highlight['kind']): Highlight | null => {
    const q = getQuestion(rq[p.key] ?? null);
    if (!q) return null;
    return {
      kind, label: highlightLabel(kind), roundKey: p.key, questionId: q.id, targetId: p.targetId,
      targetName: nameOf.get(p.targetId) ?? '', targetChoice: p.targetChoice,
      choiceText: p.targetChoice === 'A' ? q.a : q.b, a: q.a, b: q.b,
      guessers: p.guessers, correctCount: p.correctCount,
    };
  };
  // 예측자가 많은 라운드 우선, 같으면 먼저 나온 라운드
  const pool = (flag: 'fooled' | 'allRight') =>
    played.filter((p) => p[flag]).sort((x, y) => y.guessers - x.guessers);
  const fooledList = pool('fooled').map((p) => toHighlight(p, 'fooled')).filter((h): h is Highlight => !!h);
  const teleList = pool('allRight').map((p) => toHighlight(p, 'telepathy')).filter((h): h is Highlight => !!h);
  const highlights: Highlight[] = [];
  if (fooledList[0]) highlights.push(fooledList[0]);
  if (teleList[0]) highlights.push(teleList[0]);
  for (const h of [...fooledList.slice(1), ...teleList.slice(1)]) {
    if (highlights.length >= 2) break;
    highlights.push(h);
  }

  return {
    winnerIds,
    winnerNames,
    isTie,
    headline: winnerIds.length > 0 ? winnerHeadline() : noWinnerHeadline(),
    subline: isTie ? coWinnerLabel() : null,
    players: awardsPlayers,
    highlights,
  };
}

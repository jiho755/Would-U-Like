import type { Answer, Choice, Player, Question, Room } from './types';
import { ranking, scoreRound } from './logic';

export const WINNER_HEADLINE = '너 마음 제일 잘 아는 사람';
export const NO_WINNER_HEADLINE = '아직은 서로 몰랐던 우리';

export interface PlayerAward {
  playerId: string;
  name: string;
  score: number;
  rank: number;
  title: string;
  /** 왜 이 칭호인지 한 줄 (친근한 반말) */
  reason: string;
}

export interface Highlight {
  kind: 'fooled' | 'telepathy';
  label: string;
  roundKey: string;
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

export const HIGHLIGHT_LABELS = { fooled: '모두를 속인 순간', telepathy: '완벽한 텔레파시' } as const;

interface Stats {
  id: string;
  /** 연속 정답 최고 기록 */
  bestStreak: number;
  guessed: number;
  correct: number;
  targetRounds: number;
  /** 대상자였던 라운드에서 예측자 수 / 맞힌 수 */
  targetGuessers: number;
  targetCorrect: number;
  fooledRounds: number;
  allRightRounds: number;
  minorityPicks: number;
}

const FALLBACK_TITLES: { title: string; reason: string }[] = [
  { title: '분위기 메이커', reason: '함께해서 더 즐거웠어!' },
  { title: '눈치 장인', reason: '감으로 꾸준히 따라왔어!' },
  { title: '마음 수집가', reason: '오늘 다들 마음을 많이 알게 됐지?' },
  { title: '든든한 동료', reason: '끝까지 함께해 줬어!' },
  { title: '웃음 담당', reason: '이 판의 분위기는 네가 만들었어!' },
  { title: '다음 판 기대주', reason: '다음엔 더 잘 맞힐 거야!' },
  { title: '열정 참가자', reason: '끝까지 열심히 골랐어!' },
  { title: '마음 여행자', reason: '서로의 마음을 구경하고 왔어!' },
  { title: '직감 반 감성 반', reason: '느낌대로 쭉 갔어!' },
  { title: '조용한 응원단', reason: '곁에서 든든히 지켜봤어!' },
];

function parseKey(key: string): [number, number] | null {
  const m = /^(\d+)-(\d+)$/.exec(key);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/**
 * 결과 화면용 칭호/명장면 계산. 순수 함수라서 방장과 참여자가 같은 입력이면 같은 결과가 나온다 (무작위 없음).
 * - 점수/순위는 players.score (ranking 과 동일), 칭호·명장면은 전체 답 기록에서 센다.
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
  const orderIndex = new Map(ranked.map((r, i) => [r.player.id, i]));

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

  const stats = new Map<string, Stats>(
    playerIds.map((id) => [id, {
      id, bestStreak: 0, guessed: 0, correct: 0, targetRounds: 0, targetGuessers: 0, targetCorrect: 0,
      fooledRounds: 0, allRightRounds: 0, minorityPicks: 0,
    }]),
  );
  const streak = new Map<string, number>(playerIds.map((id) => [id, 0]));
  interface Played { key: string; targetId: string; targetChoice: Choice; guessers: number; correctCount: number; fooled: boolean; allRight: boolean }
  const played: Played[] = [];

  for (const { key, pos } of rounds) {
    const list = byRound.get(key)!;
    const targetId = room.target_order[pos[0]];
    if (!targetId || !nameOf.has(targetId)) continue;
    const r = scoreRound(targetId, playerIds, list);
    if (!r.targetChoice) continue; // 대상자가 안 낸 라운드는 점수도 없다
    const guessers = r.correct.length + r.wrong.length;
    for (const id of r.correct) {
      const s = stats.get(id)!;
      s.guessed++; s.correct++;
      const n = (streak.get(id) ?? 0) + 1;
      streak.set(id, n);
      s.bestStreak = Math.max(s.bestStreak, n);
    }
    for (const id of r.wrong) { stats.get(id)!.guessed++; streak.set(id, 0); }
    for (const id of r.missing) streak.set(id, 0);
    const t = stats.get(targetId)!;
    t.targetRounds++;
    t.targetGuessers += guessers;
    t.targetCorrect += r.correct.length;
    const fooled = guessers > 0 && r.correct.length === 0;
    const allRight = guessers > 0 && r.wrong.length === 0 && r.missing.length === 0;
    if (fooled) t.fooledRounds++;
    if (allRight) t.allRightRounds++;
    played.push({ key, targetId, targetChoice: r.targetChoice, guessers, correctCount: r.correct.length, fooled, allRight });
    // 소수파: 3명 이상 답했고 내 쪽이 더 적을 때
    const a = list.filter((x) => x.choice === 'A').length;
    const b = list.length - a;
    if (list.length >= 3 && a !== b) {
      const minority: Choice = a < b ? 'A' : 'B';
      for (const x of list) if (x.choice === minority && stats.has(x.player_id)) stats.get(x.player_id)!.minorityPicks++;
    }
  }

  // ── 칭호 배정: 규칙 순서대로, 한 사람에게 하나, 같은 칭호는 가능하면 한 사람만 ──
  const titles = new Map<string, { title: string; reason: string }>();
  const free = () => ranked.map((r) => r.player.id).filter((id) => !titles.has(id));
  /** 후보 중 점수가 가장 높은 한 명 (동점이면 순위 앞쪽) */
  const best = (cands: string[], value: (s: Stats) => number, min: number): string | null => {
    let pick: string | null = null;
    let pv = -Infinity;
    for (const id of cands) {
      const v = value(stats.get(id)!);
      if (v < min) continue;
      if (v > pv || (v === pv && pick !== null && orderIndex.get(id)! < orderIndex.get(pick)!)) { pick = id; pv = v; }
    }
    return pick;
  };
  const give = (id: string | null, title: string, reason: string) => { if (id) titles.set(id, { title, reason }); };
  const wrongRate = (s: Stats) => (s.targetGuessers > 0 ? 1 - s.targetCorrect / s.targetGuessers : -1);

  // 1) 공동 1등 모두 독심술사
  for (const id of winnerIds) titles.set(id, { title: '독심술사', reason: '마음을 제일 잘 읽었어!' });
  // 2) 마음 탐정: 연속 정답
  give(best(free(), (s) => s.bestStreak, 2), '마음 탐정', '연속으로 척척 맞혔어!');
  // 3) 포커페이스: 아무도 못 맞힌 적이 있는 대상자 (가장 많이 속인 사람)
  give(best(free(), (s) => (s.fooledRounds > 0 ? wrongRate(s) + s.fooledRounds : -1), 0), '포커페이스', '아무도 네 마음을 못 읽었어!');
  // 4) 투명 유리 마음: 대상자일 때 모두 맞힌 사람 (한 번도 안 속인 사람 우선)
  give(best(free(), (s) => (s.allRightRounds > 0 && s.fooledRounds === 0 ? s.allRightRounds + (1 - wrongRate(s)) : -1), 0), '투명 유리 마음', '다들 네 마음을 훤히 알았어!');
  // 5) 반전의 아이콘: 대상자일 때 절반 넘게 틀리게 한 사람
  give(best(free(), (s) => wrongRate(s), 0.5), '반전의 아이콘', '의외의 선택으로 다들 놀랐어!');
  // 6) 마이웨이: 소수파를 가장 많이 고른 사람
  give(best(free(), (s) => s.minorityPicks, 1), '마이웨이', '다수와 다른 길을 걸었어!');
  // 7) 마음의 벽: 꼴찌가 한 명뿐일 때
  if (ranked.length >= 3) {
    const lowest = ranked[ranked.length - 1].player;
    const unique = ranked.filter((r) => r.player.score === lowest.score).length === 1;
    if (unique && lowest.score < top && !titles.has(lowest.id)) give(lowest.id, '마음의 벽 (다음엔 뚫자!)', '아직은 마음이 단단했어, 다음엔 뚫자!');
  }
  // 8) 남은 사람은 순위 순서대로 겹치지 않게 (모자라면 처음부터 다시)
  const rest = free();
  rest.forEach((id, i) => {
    const f = FALLBACK_TITLES[i % FALLBACK_TITLES.length];
    titles.set(id, f);
  });

  const awardsPlayers: PlayerAward[] = ranked.map(({ player, rank }) => {
    const t = titles.get(player.id)!;
    return { playerId: player.id, name: player.name, score: player.score, rank, title: t.title, reason: t.reason };
  });

  // ── 명장면 (최대 2개, 질문 기록이 있는 라운드만) ──
  const rq = room.round_questions ?? {};
  const toHighlight = (p: Played, kind: Highlight['kind']): Highlight | null => {
    const q = getQuestion(rq[p.key] ?? null);
    if (!q) return null;
    return {
      kind, label: HIGHLIGHT_LABELS[kind], roundKey: p.key, targetId: p.targetId,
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
    headline: winnerIds.length > 0 ? WINNER_HEADLINE : NO_WINNER_HEADLINE,
    subline: isTie ? '공동 1등' : null,
    players: awardsPlayers,
    highlights,
  };
}

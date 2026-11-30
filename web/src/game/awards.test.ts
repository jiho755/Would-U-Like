import { describe, expect, it } from 'vitest';
import { computeAwards } from './awards';
import type { Answer, Choice, Player, Question } from './types';

const P = (id: string, score: number): Player => ({ room_code: 'ABCD', id, name: id.toUpperCase(), score });
const Q = (id: string): Question => ({ id, pack: 'x', level: 1, a: `${id}-에이`, b: `${id}-비`, followWrong: '', followTarget: '' });
const QS: Record<string, Question> = { q1: Q('q1'), q2: Q('q2'), q3: Q('q3'), q4: Q('q4') };
const getQ = (id: string | null) => (id ? QS[id] ?? null : null);
const ans = (key: string, player_id: string, choice: Choice): Answer => ({ room_code: 'ABCD', round_key: key, player_id, choice });
/** 한 라운드 답: 대상자 + 예측 */
const round = (key: string, picks: Record<string, Choice>) => Object.entries(picks).map(([id, c]) => ans(key, id, c));

describe('computeAwards: 1등', () => {
  it('단독 1등: 헤드라인과 이름', () => {
    const players = [P('a', 3), P('b', 1), P('c', 0)];
    const aw = computeAwards({ target_order: ['a', 'b', 'c'], round_questions: {} }, players, [], getQ);
    expect(aw.headline).toBe('너 마음 제일 잘 아는 사람');
    expect(aw.winnerIds).toEqual(['a']);
    expect(aw.isTie).toBe(false);
    expect(aw.subline).toBeNull();
    expect(aw.players[0]).toMatchObject({ playerId: 'a', rank: 1, score: 3 });
  });
  it('동점이면 모두 공동 1등', () => {
    const players = [P('a', 2), P('b', 2), P('c', 1)];
    const aw = computeAwards({ target_order: ['a', 'b', 'c'] }, players, [], getQ);
    expect(aw.winnerIds.sort()).toEqual(['a', 'b']);
    expect(aw.isTie).toBe(true);
    expect(aw.subline).toBe('공동 1등');
    expect(aw.players.map((p) => p.rank)).toEqual([1, 1, 3]);
  });
  it('모두 0점이면 1등 없음', () => {
    const aw = computeAwards({ target_order: ['a', 'b'] }, [P('a', 0), P('b', 0)], [], getQ);
    expect(aw.winnerIds).toEqual([]);
    expect(aw.headline).not.toBe('너 마음 제일 잘 아는 사람');
  });
});

describe('computeAwards: 순위', () => {
  it('순위 순서, 이름/점수만 담긴다 (칭호 없음)', () => {
    const aw = computeAwards({ target_order: [] }, [P('c', 0), P('a', 3), P('b', 2)], [], getQ);
    expect(aw.players).toEqual([
      { playerId: 'a', name: 'A', score: 3, rank: 1 },
      { playerId: 'b', name: 'B', score: 2, rank: 2 },
      { playerId: 'c', name: 'C', score: 0, rank: 3 },
    ]);
  });
});

describe('computeAwards: 명장면', () => {
  const players = [P('a', 1), P('b', 1), P('c', 0)];
  // 0-0 대상자 a=A: b=A c=A → 모두 맞힘(텔레파시) / 1-0 대상자 c=A: a=B b=B → 아무도 못 맞힘(속임)
  const answers = [
    ...round('0-0', { a: 'A', b: 'A', c: 'A' }),
    ...round('1-0', { c: 'A', a: 'B', b: 'B' }),
  ];
  const room = { target_order: ['a', 'c', 'b'], round_questions: { '0-0': 'q1', '1-0': 'q2' } };

  it('속인 순간 + 텔레파시 각 1개, 질문/대상자/선택 포함', () => {
    const aw = computeAwards(room, players, answers, getQ);
    expect(aw.highlights.map((h) => h.kind).sort()).toEqual(['fooled', 'telepathy']);
    const fooled = aw.highlights.find((h) => h.kind === 'fooled')!;
    expect(fooled).toMatchObject({ label: '모두를 속인 순간', targetName: 'C', targetChoice: 'A', a: 'q2-에이', b: 'q2-비', choiceText: 'q2-에이' });
    const tele = aw.highlights.find((h) => h.kind === 'telepathy')!;
    expect(tele).toMatchObject({ label: '완벽한 텔레파시', targetName: 'A', roundKey: '0-0' });
  });
  it('최대 2개', () => {
    const many = [
      ...answers,
      ...round('2-0', { b: 'B', a: 'A', c: 'A' }), // 대상자 b=B: 아무도 못 맞힘
    ];
    const aw = computeAwards({ ...room, round_questions: { ...room.round_questions, '2-0': 'q3' } }, players, many, getQ);
    expect(aw.highlights.length).toBeLessThanOrEqual(2);
  });
  it('round_questions 가 없거나 비어 있으면 명장면만 건너뛴다', () => {
    for (const rq of [undefined, null, {}]) {
      const aw = computeAwards({ target_order: room.target_order, round_questions: rq }, players, answers, getQ);
      expect(aw.highlights).toEqual([]);
      expect(aw.players).toHaveLength(3);
    }
  });
  it('일부 라운드만 기록돼 있으면 그 라운드만', () => {
    const aw = computeAwards({ ...room, round_questions: { '1-0': 'q2' } }, players, answers, getQ);
    expect(aw.highlights.map((h) => h.roundKey)).toEqual(['1-0']);
  });
  it('모르는 질문 id 는 건너뛴다', () => {
    const aw = computeAwards({ ...room, round_questions: { '0-0': 'nope', '1-0': 'nope2' } }, players, answers, getQ);
    expect(aw.highlights).toEqual([]);
  });
  it('대상자가 안 낸 라운드는 명장면 후보가 아니다', () => {
    const aw = computeAwards({ target_order: ['a'], round_questions: { '0-0': 'q1' } }, players, round('0-0', { b: 'A', c: 'A' }), getQ);
    expect(aw.highlights).toEqual([]);
  });
});

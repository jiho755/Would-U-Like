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
  it('단독 1등: 헤드라인과 이름, 독심술사', () => {
    const players = [P('a', 3), P('b', 1), P('c', 0)];
    const aw = computeAwards({ target_order: ['a', 'b', 'c'], round_questions: {} }, players, [], getQ);
    expect(aw.headline).toBe('너 마음 제일 잘 아는 사람');
    expect(aw.winnerIds).toEqual(['a']);
    expect(aw.isTie).toBe(false);
    expect(aw.subline).toBeNull();
    expect(aw.players[0]).toMatchObject({ playerId: 'a', rank: 1, title: '독심술사' });
  });
  it('동점이면 모두 공동 1등 + 독심술사', () => {
    const players = [P('a', 2), P('b', 2), P('c', 1)];
    const aw = computeAwards({ target_order: ['a', 'b', 'c'] }, players, [], getQ);
    expect(aw.winnerIds.sort()).toEqual(['a', 'b']);
    expect(aw.isTie).toBe(true);
    expect(aw.subline).toBe('공동 1등');
    expect(aw.players.filter((p) => p.title === '독심술사')).toHaveLength(2);
  });
  it('모두 0점이면 1등 없음', () => {
    const aw = computeAwards({ target_order: ['a', 'b'] }, [P('a', 0), P('b', 0)], [], getQ);
    expect(aw.winnerIds).toEqual([]);
    expect(aw.headline).not.toBe('너 마음 제일 잘 아는 사람');
    expect(aw.players.every((p) => p.title !== '독심술사')).toBe(true);
  });
});

describe('computeAwards: 칭호', () => {
  it('마음 탐정(연속 정답), 포커페이스(아무도 못 맞힘), 투명 유리 마음(모두 맞힘)', () => {
    // 대상자 순서: d, b, c   (a 가 계속 맞힘)
    // 0-0 대상자 d=A: a=A b=A c=A → 모두 맞힘 → d 투명 유리 마음
    // 1-0 대상자 b=A: a=A c=B d=B → a만 맞힘
    // 2-0 대상자 c=A: a=A b=B d=B → a만 맞힘
    const players = [P('a', 3), P('b', 1), P('c', 1), P('d', 0)];
    const answers = [
      ...round('0-0', { d: 'A', a: 'A', b: 'A', c: 'A' }),
      ...round('1-0', { b: 'A', a: 'A', c: 'B', d: 'B' }),
      ...round('2-0', { c: 'A', a: 'A', b: 'B', d: 'B' }),
    ];
    const aw = computeAwards({ target_order: ['d', 'b', 'c'] }, players, answers, getQ);
    const t = Object.fromEntries(aw.players.map((p) => [p.playerId, p.title]));
    expect(t.a).toBe('독심술사'); // 1등이 우선
    expect(t.d).toBe('투명 유리 마음');
    // b, c 는 각각 한 명만 맞힌 대상자(2/3 틀림) → 반전의 아이콘 은 한 명에게만
    expect(Object.values(t).filter((x) => x === '반전의 아이콘').length).toBeLessThanOrEqual(1);
  });
  it('포커페이스: 대상자일 때 아무도 못 맞힌 사람', () => {
    const players = [P('a', 1), P('b', 1), P('c', 0)];
    // 0-0 대상자 c=A: a=B b=B → 아무도 못 맞힘 / 1-0 대상자 a=A: b=A c=B
    const answers = [...round('0-0', { c: 'A', a: 'B', b: 'B' }), ...round('1-0', { a: 'A', b: 'A', c: 'B' })];
    const aw = computeAwards({ target_order: ['c', 'a', 'b'] }, players, answers, getQ);
    expect(aw.players.find((p) => p.playerId === 'c')!.title).toBe('포커페이스');
  });
  it('마음 탐정: 2연속 이상 맞힌 사람 (1등이 아닐 때)', () => {
    const players = [P('w', 5), P('a', 2), P('b', 0)];
    // a 가 두 라운드 연속 맞힘 (대상자 w, b)
    const answers = [...round('0-0', { w: 'A', a: 'A', b: 'B' }), ...round('1-0', { b: 'B', a: 'B', w: 'A' })];
    const aw = computeAwards({ target_order: ['w', 'b'] }, players, answers, getQ);
    expect(aw.players.find((p) => p.playerId === 'a')!.title).toBe('마음 탐정');
  });
  it('마이웨이: 소수파를 가장 많이 고른 사람', () => {
    const players = [P('w', 9), P('a', 1), P('b', 1), P('c', 1)];
    // 두 라운드 모두 c 만 B (소수파)
    const answers = [
      ...round('0-0', { w: 'A', a: 'A', b: 'A', c: 'B' }),
      ...round('1-0', { a: 'A', w: 'A', b: 'A', c: 'B' }),
    ];
    const aw = computeAwards({ target_order: ['w', 'a'] }, players, answers, getQ);
    expect(aw.players.find((p) => p.playerId === 'c')!.title).toBe('마이웨이');
  });
  it('마음의 벽: 꼴찌가 한 명뿐일 때 (1등이 아니고 다른 칭호가 없으면)', () => {
    const players = [P('a', 3), P('b', 2), P('c', 0)];
    const aw = computeAwards({ target_order: ['a', 'b', 'c'] }, players, [], getQ);
    expect(aw.players.find((p) => p.playerId === 'c')!.title).toBe('마음의 벽 (다음엔 뚫자!)');
  });
  it('꼴찌가 동점이면 마음의 벽을 주지 않는다', () => {
    const aw = computeAwards({ target_order: [] }, [P('a', 3), P('b', 0), P('c', 0)], [], getQ);
    expect(aw.players.some((p) => p.title.startsWith('마음의 벽'))).toBe(false);
  });
  it('모든 참여자에게 칭호가 있고 (공동 1등 제외) 서로 겹치지 않는다', () => {
    const players = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) => P(id, 7 - i));
    const aw = computeAwards({ target_order: players.map((p) => p.id) }, players, [], getQ);
    expect(aw.players).toHaveLength(7);
    const titles = aw.players.map((p) => p.title);
    expect(titles.every((x) => x.length > 0)).toBe(true);
    expect(new Set(titles).size).toBe(titles.length);
  });
  it('같은 입력이면 항상 같은 결과 (무작위 없음)', () => {
    const players = [P('a', 1), P('b', 1), P('c', 1), P('d', 0)];
    const answers = [...round('0-0', { a: 'A', b: 'A', c: 'B', d: 'B' })];
    const run = () => computeAwards({ target_order: ['a', 'b', 'c', 'd'] }, players, answers, getQ).players.map((p) => p.title);
    expect(run()).toEqual(run());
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
      expect(aw.players).toHaveLength(3); // 칭호는 그대로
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

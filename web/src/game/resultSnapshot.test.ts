import { describe, expect, it } from 'vitest';
import { computeAwards } from './awards';
import {
  RESULT_ID_ALPHABET, buildResultSnapshot, generateResultId, isValidResultId, parseSnapshot, shareText, snapshotToAwards,
} from './resultSnapshot';
import type { Answer, Choice, Player, Question } from './types';

const P = (id: string, score: number): Player => ({ room_code: 'ABCD', id, name: id.toUpperCase(), score });
const Q = (id: string): Question => ({ id, pack: 'x', level: 1, a: `${id}-에이`, b: `${id}-비`, followWrong: '', followTarget: '' });
const getQ = (id: string | null) => (id ? Q(id) : null);
const ans = (key: string, player_id: string, choice: Choice): Answer => ({ room_code: 'ABCD', round_key: key, player_id, choice });
const labels = { packLabel: (id: string) => `팩-${id}`, levelLabel: (l: number) => `맛${l}` };
const room = { pack_id: 'daily', level: 2, per_target: 3 };
const when = new Date('2026-12-03T05:00:00Z');

describe('buildResultSnapshot', () => {
  const players = [P('a', 3), P('b', 1), P('c', 0)];
  const answers = [ans('0-0', 'a', 'A'), ans('0-0', 'b', 'A'), ans('0-0', 'c', 'A')];
  const aw = computeAwards({ target_order: ['a', 'b', 'c'], round_questions: { '0-0': 'q1' } }, players, answers, getQ);

  it('설정/우승/순위/명장면을 이름만으로 담는다', () => {
    const s = buildResultSnapshot(aw, room, when, labels);
    expect(s).toMatchObject({
      v: 1, packId: 'daily', packLabel: '팩-daily', level: 2, levelLabel: '맛2', perTarget: 3, playerCount: 3,
      createdAt: '2026-12-03T05:00:00.000Z',
      winner: { names: ['A'], score: 3, coWinner: false, noWinner: false },
    });
    expect(s.ranking).toEqual([{ rank: 1, name: 'A', score: 3 }, { rank: 2, name: 'B', score: 1 }, { rank: 3, name: 'C', score: 0 }]);
    expect(s.highlights[0]).toMatchObject({ kind: 'telepathy', targetName: 'A', choiceText: 'q1-에이' });
    expect(JSON.stringify(s)).not.toMatch(/playerId|targetId|roundKey/);
  });
  it('공동 1등 / 우승자 없음', () => {
    const tie = computeAwards({ target_order: [] }, [P('a', 2), P('b', 2)], [], getQ);
    expect(buildResultSnapshot(tie, room, when, labels).winner).toMatchObject({ names: ['A', 'B'], coWinner: true, noWinner: false, score: 2 });
    const none = computeAwards({ target_order: [] }, [P('a', 0), P('b', 0)], [], getQ);
    expect(buildResultSnapshot(none, room, when, labels).winner).toEqual({ names: [], score: 0, coWinner: false, noWinner: true });
  });
  it('스냅샷 → Awards 변환이 화면 컴포넌트가 쓰는 값을 되살린다', () => {
    const back = snapshotToAwards(buildResultSnapshot(aw, room, when, labels));
    expect(back.headline).toBe(aw.headline);
    expect(back.winnerNames).toEqual(aw.winnerNames);
    expect(back.players.map((p) => [p.rank, p.name, p.score])).toEqual(aw.players.map((p) => [p.rank, p.name, p.score]));
    expect(back.highlights.map((h) => h.choiceText)).toEqual(aw.highlights.map((h) => h.choiceText));
  });
  it('parseSnapshot: 모양이 틀리면 null', () => {
    const s = buildResultSnapshot(aw, room, when, labels);
    expect(parseSnapshot(JSON.parse(JSON.stringify(s)))).toEqual(s);
    expect(parseSnapshot(null)).toBeNull();
    expect(parseSnapshot({ v: 2 })).toBeNull();
    expect(parseSnapshot({ v: 1, winner: {}, ranking: [], highlights: [] })).toBeNull();
  });
});

describe('shareText', () => {
  const t = (names: string[], co = false) => shareText({ appName: '니픽내픽', winner: { names, coWinner: co, noWinner: names.length === 0 } });
  it('단독/공동/없음', () => {
    expect(t(['가나'])).toBe('니픽내픽 결과: 너 마음 제일 잘 아는 사람은 가나!');
    expect(t(['가나', '다라'], true)).toBe('니픽내픽 결과: 너 마음 제일 잘 아는 사람은 공동 1등 가나, 다라!');
    expect(t([])).toContain('다음 판에');
  });
});

describe('generateResultId', () => {
  it('10자, 헷갈리는 글자 없음, 매번 다름', () => {
    const ids = new Set(Array.from({ length: 200 }, () => generateResultId()));
    expect(ids.size).toBe(200);
    for (const id of ids) {
      expect(id).toHaveLength(10);
      expect(isValidResultId(id)).toBe(true);
      for (const ch of id) expect(RESULT_ID_ALPHABET).toContain(ch);
    }
    expect(RESULT_ID_ALPHABET).not.toMatch(/[0oO1lIi]/);
  });
  it('편향 방지: 범위 밖 바이트는 버리고 다시 뽑는다', () => {
    const n = RESULT_ID_ALPHABET.length;
    const limit = 256 - (256 % n);
    let calls = 0;
    const rand = (len: number) => new Uint8Array(len).fill(calls++ === 0 ? 255 : limit - 1);
    const id = generateResultId(rand);
    expect(calls).toBeGreaterThan(1);
    expect(id).toBe(RESULT_ID_ALPHABET[(limit - 1) % n].repeat(10));
  });
});

import { describe, expect, it } from 'vitest';
import { totalScores } from './logic';
import type { Choice } from './types';

/**
 * supabase/migrations/0007_reveal_rpc.sql 의 점수 계산을 같은 구조(집합 연산)로 옮긴 참조 구현.
 * SQL 은 별도로 PostgreSQL 에서 같은 규칙의 무작위 시나리오 300개로 totalScores 와 비교해 일치를 확인했다.
 * 여기서는 같은 픽스처로 JS 쪽 두 구현(totalScores = 클라이언트/목, sqlEquivalent = SQL)이 같음을 고정한다.
 */
type Ans = { round_key: string; player_id: string; choice: Choice };

function sqlEquivalent(targetOrder: string[], targetIndex: number, qIndex: number, playerIds: string[], answers: Ans[]): Record<string, number> {
  // parsed: 형식이 맞는 round_key 만
  const parsed = answers
    .filter((a) => /^[0-9]+-[0-9]+$/.test(a.round_key))
    .map((a) => { const [t, q] = a.round_key.split('-').map(Number); return { player_id: a.player_id, choice: a.choice, t, q }; });
  // in_range: (t, q) <= (target_index, q_index)
  const inRange = parsed.filter((r) => r.t < targetIndex || (r.t === targetIndex && r.q <= qIndex));
  // scored: 예측자의 답이 그 라운드 대상자(target_order[t + 1], 1부터)의 답과 같으면 +1
  const pts = new Map<string, number>();
  for (const r of inRange) {
    const tr = inRange.find((x) => x.t === r.t && x.q === r.q && x.player_id === targetOrder[r.t]);
    if (tr && r.player_id !== tr.player_id && r.choice === tr.choice) pts.set(r.player_id, (pts.get(r.player_id) ?? 0) + 1);
  }
  // update players set score = coalesce(pts, 0)
  return Object.fromEntries(playerIds.map((id) => [id, pts.get(id) ?? 0]));
}

const A = (round_key: string, player_id: string, choice: Choice): Ans => ({ round_key, player_id, choice });

describe('reveal_round 점수 규칙 = totalScores', () => {
  const order = ['t1', 't2', 't3'];
  const players = ['t1', 't2', 't3', 'p4'];

  it('여러 라운드: 맞힌 사람 +1, 대상자 0, 안 낸 사람/틀린 사람 0', () => {
    const answers = [
      A('0-0', 't1', 'A'), A('0-0', 't2', 'A'), A('0-0', 't3', 'B'), // t2 +1
      A('0-1', 't1', 'B'), A('0-1', 't2', 'B'), A('0-1', 't3', 'B'), A('0-1', 'p4', 'B'), // t2,t3,p4 +1
      A('1-0', 't2', 'A'), A('1-0', 't1', 'A'), A('1-0', 'p4', 'B'), // t1 +1 (t3 안 냄)
    ];
    const expected = { t1: 1, t2: 2, t3: 1, p4: 1 };
    expect(totalScores(order, players, answers, '1-0')).toEqual(expected);
    expect(sqlEquivalent(order, 1, 0, players, answers)).toEqual(expected);
  });

  it('대상자가 안 낸 라운드는 점수가 없고, 현재 라운드 뒤의 답은 무시', () => {
    const answers = [
      A('0-0', 't2', 'A'), A('0-0', 't3', 'A'), // 대상자 t1 이 안 냄 → 0
      A('1-0', 't2', 'B'), A('1-0', 't1', 'B'), // 현재 라운드: t1 +1
      A('2-0', 't3', 'A'), A('2-0', 't1', 'A'), // 미래 라운드 → 무시
      A('1-1', 't2', 'A'), A('1-1', 't1', 'A'), // 같은 대상자의 다음 질문도 미래 → 무시
    ];
    const expected = { t1: 1, t2: 0, t3: 0, p4: 0 };
    expect(totalScores(order, players, answers, '1-0')).toEqual(expected);
    expect(sqlEquivalent(order, 1, 0, players, answers)).toEqual(expected);
  });

  it('나간 참여자(목록에 없음)의 답은 무시, 대상자가 나가도 그 답으로 다른 사람은 득점', () => {
    const answers = [
      A('0-0', 'gone', 'A'), A('0-0', 't2', 'A'), A('0-0', 't3', 'A'),
    ];
    const ord = ['gone', 't2', 't3'];
    const pl = ['t2', 't3'];
    expect(totalScores(ord, pl, answers, '0-0')).toEqual({ t2: 1, t3: 1 });
    expect(sqlEquivalent(ord, 0, 0, pl, answers)).toEqual({ t2: 1, t3: 1 });
  });

  it('target_order 밖의 라운드(대상자 없음)와 잘못된 round_key 는 무시', () => {
    const answers = [A('5-0', 't2', 'A'), A('5-0', 't3', 'A'), A('x-y', 't2', 'A'), A('0-0', 't1', 'A'), A('0-0', 't2', 'A')];
    expect(totalScores(order, players, answers, '9-9')).toEqual({ t1: 0, t2: 1, t3: 0, p4: 0 });
    expect(sqlEquivalent(order, 9, 9, players, answers)).toEqual({ t1: 0, t2: 1, t3: 0, p4: 0 });
  });

  it('무작위 시나리오 500개에서 두 구현이 같다', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    for (let s = 0; s < 500; s++) {
      const n = 2 + Math.floor(rnd() * 5);
      const ids = Array.from({ length: n }, (_, i) => `p${i}`);
      const ord = [...ids].sort(() => rnd() - 0.5);
      if (rnd() < 0.3) ord.splice(Math.floor(rnd() * (ord.length + 1)), 0, 'kicked');
      const per = 1 + Math.floor(rnd() * 3);
      const ti = Math.floor(rnd() * ord.length), qi = Math.floor(rnd() * per);
      const answers: Ans[] = [];
      for (let t = 0; t <= ord.length; t++) for (let q = 0; q < per; q++) {
        for (const p of [...ids, 'kicked', 'ghost']) if (rnd() < 0.8) answers.push(A(`${t}-${q}`, p, rnd() < 0.5 ? 'A' : 'B'));
      }
      const pl = ids.filter(() => rnd() < 0.9);
      expect(sqlEquivalent(ord, ti, qi, pl, answers)).toEqual(totalScores(ord, pl, answers, `${ti}-${qi}`));
    }
  });
});

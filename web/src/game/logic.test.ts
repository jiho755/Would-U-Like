import { describe, expect, it } from 'vitest';
import {
  ROOM_CODE_ALPHABET,
  allSubmitted,
  canStart,
  cleanName,
  normalizeName,
  isNameTaken,
  generateRoomCode,
  isValidRoomCode,
  nextPosition,
  offlineIds,
  allSubmittedOnline,
  skipTargetPatch,
  pickQuestion,
  ranking,
  totalScores,
  roundKey,
  scoreRound,
  shuffle,
  startGamePatch,
  roundAnswers,
  planReset,
  withRoundQuestion,
  RESET_ROOM_PATCH,
  roomNeedsReread,
  submissionState,
} from './logic';
import type { Player, Question } from './types';
import { loadAllQuestions } from './questions';
import { FREE_PACKS } from '../billing/catalog';

const seq = (...vals: number[]) => {
  let i = 0;
  return () => vals[i++ % vals.length];
};

describe('방 코드', () => {
  it('4자리이고 헷갈리는 문자(0 O 1 I)가 없다', () => {
    for (let i = 0; i < 500; i++) {
      const c = generateRoomCode();
      expect(c).toMatch(/^[A-Z0-9]{4}$/);
      expect(c).not.toMatch(/[01OI]/);
      expect(isValidRoomCode(c)).toBe(true);
    }
    expect(ROOM_CODE_ALPHABET).toHaveLength(32);
  });
  it('난수 0과 ~1 경계에서도 범위를 벗어나지 않는다', () => {
    expect(generateRoomCode(() => 0)).toBe('AAAA');
    expect(generateRoomCode(() => 0.999999)).toBe('9999');
  });
  it('검증', () => {
    expect(isValidRoomCode('AB2C')).toBe(true);
    expect(isValidRoomCode('AB0C')).toBe(false);
    expect(isValidRoomCode('ABC')).toBe(false);
    expect(isValidRoomCode('abcd')).toBe(false);
  });
});

describe('셔플/시작', () => {
  it('원본을 바꾸지 않고 모든 원소를 보존한다', () => {
    const src = ['a', 'b', 'c', 'd'];
    const out = shuffle(src);
    expect(src).toEqual(['a', 'b', 'c', 'd']);
    expect([...out].sort()).toEqual(src);
  });
  it('시작 패치', () => {
    const p = startGamePatch(['x', 'y', 'z']);
    expect(p.status).toBe('intro');
    expect([...(p.target_order ?? [])].sort()).toEqual(['x', 'y', 'z']);
    expect(p.target_index).toBe(0);
    expect(p.q_index).toBe(0);
  });
  it('최소 인원', () => {
    expect(canStart(1)).toBe(false);
    expect(canStart(2)).toBe(true);
  });
  it('이름 검증', () => {
    expect(cleanName('  지호 ')).toBe('지호');
    expect(cleanName('  지   호 ')).toBe('지 호');
    expect(cleanName('JiHo')).toBe('JiHo');
    expect(cleanName('   ')).toBeNull();
    expect(cleanName('열한글자이름이에요요요')).toBeNull();
    expect(cleanName('열글자이름이에요요요')).toBe('열글자이름이에요요요');
  });
});

describe('질문 뽑기', () => {
  const mk = (id: string, pack: string, level: 1 | 2 | 3): Question => ({
    id, pack, level, a: 'a', b: 'b', followWrong: 'w', followTarget: 't',
  });
  const pool = [
    mk('d1', 'daily', 1), mk('d2', 'daily', 2), mk('d3', 'daily', 3),
    mk('d4', 'daily', 3), mk('d5', 'daily', 3), mk('w1', 'work', 3),
  ];

  it('팩과 고른 수위가 정확히 같은 질문만 (매운맛이면 매운맛만)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 80; i++) seen.add(pickQuestion(pool, { pack: 'daily', level: 3, usedIds: [] })!.id);
    expect([...seen].sort()).toEqual(['d3', 'd4', 'd5']);
    expect(pickQuestion(pool, { pack: 'daily', level: 2, usedIds: [] })!.id).toBe('d2');
    expect(pickQuestion(pool, { pack: 'daily', level: 1, usedIds: [] })!.id).toBe('d1');
  });
  it('이미 나온 질문은 다시 안 나오고, 소진되면 null', () => {
    const used: string[] = [];
    for (let i = 0; i < 3; i++) {
      const q = pickQuestion(pool, { pack: 'daily', level: 3, usedIds: used })!;
      expect(used).not.toContain(q.id);
      used.push(q.id);
    }
    expect(used.sort()).toEqual(['d3', 'd4', 'd5']);
    expect(pickQuestion(pool, { pack: 'daily', level: 3, usedIds: used })).toBeNull();
  });
  it('난수에 따라 선택한다', () => {
    expect(pickQuestion(pool, { pack: 'daily', level: 3, usedIds: [] }, seq(0))!.id).toBe('d3');
    expect(pickQuestion(pool, { pack: 'daily', level: 3, usedIds: [] }, seq(0.99))!.id).toBe('d5');
  });
  it('번들 질문 데이터: 무료 팩의 모든 수위에서 그 수위 질문이 나온다', async () => {
    const ALL_QUESTIONS = await loadAllQuestions();
    expect(FREE_PACKS.length).toBeGreaterThanOrEqual(1);
    for (const pack of FREE_PACKS) {
      for (const level of [1, 2, 3]) {
        const q = pickQuestion(ALL_QUESTIONS, { pack, level, usedIds: [] });
        expect(q, `${pack} ${level}`).not.toBeNull();
        expect(q!.level).toBe(level);
      }
    }
  });
});

describe('점수 계산', () => {
  const ids = ['t', 'a', 'b', 'c'];
  it('대상자와 같은 답을 낸 예측자 +1, 대상자는 점수 없음', () => {
    const r = scoreRound('t', ids, [
      { player_id: 't', choice: 'A' },
      { player_id: 'a', choice: 'A' },
      { player_id: 'b', choice: 'B' },
      { player_id: 'c', choice: 'A' },
    ]);
    expect(r.targetChoice).toBe('A');
    expect(r.correct).toEqual(['a', 'c']);
    expect(r.wrong).toEqual(['b']);
    expect(r.deltas).toEqual({ t: 0, a: 1, b: 0, c: 1 });
  });
  it('모두 맞히면 틀린 사람 없음', () => {
    const r = scoreRound('t', ids, ids.map((id) => ({ player_id: id, choice: 'B' as const })));
    expect(r.wrong).toEqual([]);
  });
  it('안 낸 사람은 맞음도 틀림도 아니고 0점', () => {
    const r = scoreRound('t', ids, [
      { player_id: 't', choice: 'B' },
      { player_id: 'a', choice: 'B' },
    ]);
    expect(r.missing).toEqual(['b', 'c']);
    expect(r.wrong).toEqual([]);
    expect(r.deltas.b).toBe(0);
  });
  it('대상자가 안 냈으면 아무도 점수를 못 받는다', () => {
    const r = scoreRound('t', ids, [{ player_id: 'a', choice: 'A' }]);
    expect(r.targetChoice).toBeNull();
    expect(Object.values(r.deltas).every((d) => d === 0)).toBe(true);
  });
  it('제출 완료 판정', () => {
    expect(allSubmitted(ids, [{ player_id: 't' }, { player_id: 'a' }])).toBe(false);
    expect(allSubmitted(ids, ids.map((p) => ({ player_id: p })))).toBe(true);
    expect(allSubmitted([], [])).toBe(false);
  });
});

describe('다음 상태', () => {
  it('대상자당 질문이 남으면 같은 대상자의 다음 질문', () => {
    expect(nextPosition({ targetIndex: 0, qIndex: 0, perTarget: 3, targetCount: 3 })).toEqual({
      status: 'choosing', targetIndex: 0, qIndex: 1,
    });
  });
  it('질문이 끝나면 다음 대상자 소개', () => {
    expect(nextPosition({ targetIndex: 0, qIndex: 2, perTarget: 3, targetCount: 3 })).toEqual({
      status: 'intro', targetIndex: 1, qIndex: 0,
    });
  });
  it('모두 돌면 ended', () => {
    expect(nextPosition({ targetIndex: 2, qIndex: 2, perTarget: 3, targetCount: 3 }).status).toBe('ended');
  });
  it('전체 흐름: 3명 x 2문항 = 6라운드', () => {
    let pos = { targetIndex: 0, qIndex: 0 };
    let rounds = 1; // 첫 대상자 소개 뒤 첫 질문
    for (;;) {
      const n = nextPosition({ ...pos, perTarget: 2, targetCount: 3 });
      if (n.status === 'ended') break;
      pos = { targetIndex: n.targetIndex, qIndex: n.qIndex };
      rounds += 1; // choosing이면 바로 질문, intro면 소개 뒤 첫 질문
    }
    expect(rounds).toBe(6);
    expect(roundKey(2, 1)).toBe('2-1');
  });
});

describe('순위', () => {
  it('동점은 같은 순위', () => {
    const mk = (id: string, score: number): Player => ({ room_code: 'ABCD', id, name: id, score });
    const r = ranking([mk('a', 1), mk('b', 3), mk('c', 3), mk('d', 0)]);
    expect(r.map((x) => [x.player.id, x.rank])).toEqual([['b', 1], ['c', 1], ['a', 3], ['d', 4]]);
  });
});

describe('totalScores', () => {
  const order = ['t', 'u'];
  const ids = ['t', 'u', 'a'];
  const ans = (round_key: string, player_id: string, choice: 'A' | 'B') => ({ round_key, player_id, choice });
  const answers = [
    ans('0-0', 't', 'A'), ans('0-0', 'u', 'A'), ans('0-0', 'a', 'B'),
    ans('0-1', 't', 'B'), ans('0-1', 'u', 'B'), ans('0-1', 'a', 'B'),
    ans('1-0', 'u', 'A'), ans('1-0', 't', 'A'), ans('1-0', 'a', 'A'),
  ];
  it('여러 라운드를 누적한다', () => {
    expect(totalScores(order, ids, answers, '0-1')).toEqual({ t: 0, u: 2, a: 1 });
    expect(totalScores(order, ids, answers, '1-0')).toEqual({ t: 1, u: 2, a: 2 });
  });
  it('대상자가 안 낸 라운드는 0점', () => {
    const a2 = [ans('0-0', 'u', 'A'), ans('0-0', 'a', 'A'), ans('0-1', 't', 'B'), ans('0-1', 'a', 'B')];
    expect(totalScores(order, ids, a2, '0-1')).toEqual({ t: 0, u: 0, a: 1 });
  });
  it('같은 라운드를 여러 번 계산해도 같다', () => {
    const once = totalScores(order, ids, answers, '0-0');
    expect(totalScores(order, ids, answers, '0-0')).toEqual(once);
    expect(once).toEqual({ t: 0, u: 1, a: 0 });
  });
  it('미래 라운드의 답은 무시한다', () => {
    expect(totalScores(order, ids, answers, '0-0')).toEqual({ t: 0, u: 1, a: 0 });
    expect(totalScores(order, ids, answers, '0-1')).toEqual({ t: 0, u: 2, a: 1 });
  });
});

describe('접속 상태 처리', () => {
  const ids = ['t', 'a', 'b'];

  it('offlineIds: 동기화 전(null)에는 아무도 오프라인이 아니다', () => {
    expect([...offlineIds(ids, null)]).toEqual([]);
    expect([...offlineIds(ids, new Set(['t', 'a']))]).toEqual(['b']);
  });

  it('allSubmittedOnline: 오프라인 예측자는 빼고 판단한다', () => {
    const off = new Set(['b']);
    expect(allSubmittedOnline('t', ids, off, [{ player_id: 't' }])).toBe(false);
    expect(allSubmittedOnline('t', ids, off, [{ player_id: 't' }, { player_id: 'a' }])).toBe(true);
    // 오프라인이 아니면 전원 필요
    expect(allSubmittedOnline('t', ids, new Set(), [{ player_id: 't' }, { player_id: 'a' }])).toBe(false);
  });

  it('allSubmittedOnline: 대상자는 오프라인이어도 반드시 제출해야 한다', () => {
    const off = new Set(['t']);
    expect(allSubmittedOnline('t', ids, off, [{ player_id: 'a' }, { player_id: 'b' }])).toBe(false);
    expect(allSubmittedOnline('t', ids, off, [{ player_id: 't' }, { player_id: 'a' }, { player_id: 'b' }])).toBe(true);
  });

  it('allSubmittedOnline: 대상자가 목록에 없으면 false', () => {
    expect(allSubmittedOnline('x', ids, new Set(), ids.map((player_id) => ({ player_id })))).toBe(false);
  });

  it('skipTargetPatch: 다음 대상자 intro, 마지막이면 ended', () => {
    expect(skipTargetPatch({ targetIndex: 0, targetCount: 3 })).toEqual({
      status: 'intro', target_index: 1, q_index: 0, question_id: null,
    });
    expect(skipTargetPatch({ targetIndex: 1, targetCount: 3 })).toMatchObject({ status: 'intro', target_index: 2 });
    expect(skipTargetPatch({ targetIndex: 2, targetCount: 3 })).toEqual({ status: 'ended' });
  });

  it('오프라인 참여자가 안 낸 라운드도 점수는 그대로 (안 낸 사람 0점)', () => {
    const r = scoreRound('t', ids, [
      { player_id: 't', choice: 'A' },
      { player_id: 'a', choice: 'A' },
    ]);
    expect(r.deltas).toEqual({ t: 0, a: 1, b: 0 });
    expect(r.missing).toEqual(['b']);
  });
});

describe('라운드 답 거르기', () => {
  const all = [
    { room_code: 'ABCD', round_key: '0-0', player_id: 'a', choice: 'A' as const },
    { room_code: 'ABCD', round_key: '0-1', player_id: 'a', choice: 'B' as const },
    { room_code: 'ABCD', round_key: '0-1', player_id: 'b', choice: 'A' as const },
    { room_code: 'ABCD', round_key: '1-0', player_id: 'b', choice: 'A' as const },
  ];
  it('현재 round_key 의 답만 남긴다', () => {
    expect(roundAnswers(all, '0-1').map((a) => a.player_id)).toEqual(['a', 'b']);
    expect(roundAnswers(all, '1-0')).toHaveLength(1);
  });
  it('없는 라운드는 빈 배열 ("1-0" 과 "0-1"을 혼동하지 않는다)', () => {
    expect(roundAnswers(all, '2-0')).toEqual([]);
    expect(roundAnswers(all, '0-10')).toEqual([]);
  });
});

describe('한 판 더 (resetRoom 계획)', () => {
  it('rooms 를 대기실 상태로: 순서·대상자·질문 위치 초기화', () => {
    const plan = planReset(['a', 'b'], new Set(['a', 'b']));
    expect(plan.roomPatch).toEqual({ status: 'lobby', target_order: [], target_index: 0, q_index: 0, question_id: null, round_questions: {}, result_id: null });
    expect(plan.removeIds).toEqual([]);
    expect(plan.keepIds).toEqual(['a', 'b']);
  });
  it('오프라인(접속 집합에 없는) 참여자만 정리한다', () => {
    const plan = planReset(['a', 'b', 'c'], new Set(['a', 'c']));
    expect(plan.removeIds).toEqual(['b']);
    expect(plan.keepIds).toEqual(['a', 'c']);
  });
  it('접속 상태 첫 동기화 전(null)이면 아무도 지우지 않는다', () => {
    const plan = planReset(['a', 'b'], null);
    expect(plan.removeIds).toEqual([]);
    expect(plan.keepIds).toEqual(['a', 'b']);
  });
  it('계획의 roomPatch 를 고쳐도 상수는 안 변한다', () => {
    planReset([], null).roomPatch.target_order!.push('x');
    expect(RESET_ROOM_PATCH.target_order).toEqual([]);
  });
});

describe('방 변화 → 다시 읽기 필요 여부', () => {
  const base = { status: 'choosing' as const, target_index: 0, q_index: 0 };
  it('단계·라운드가 바뀌면 true, 설정만 바뀌면 false', () => {
    expect(roomNeedsReread(null, base)).toBe(true);
    expect(roomNeedsReread(base, { ...base, status: 'reveal' })).toBe(true);
    expect(roomNeedsReread(base, { ...base, q_index: 1 })).toBe(true);
    expect(roomNeedsReread(base, { ...base })).toBe(false);
  });
});

describe('round_questions (명장면용 라운드별 질문 기록)', () => {
  it('withRoundQuestion: 기존 기록을 유지하고 라운드 키로 추가, 원본은 안 바꾼다', () => {
    const prev = { '0-0': 'q1' };
    const next = withRoundQuestion(prev, 1, 2, 'q9');
    expect(next).toEqual({ '0-0': 'q1', '1-2': 'q9' });
    expect(prev).toEqual({ '0-0': 'q1' });
  });
  it('withRoundQuestion: 기록이 없거나 null 이어도 된다 (마이그레이션 전 DB)', () => {
    expect(withRoundQuestion(undefined, 0, 0, 'a')).toEqual({ '0-0': 'a' });
    expect(withRoundQuestion(null, 0, 1, 'b')).toEqual({ '0-1': 'b' });
  });
  it('시작/다시 시작 패치는 기록을 비운다', () => {
    expect(startGamePatch(['x', 'y']).round_questions).toEqual({});
    expect(RESET_ROOM_PATCH.round_questions).toEqual({});
    expect(planReset(['a'], null).roomPatch.round_questions).toEqual({});
  });
  it('다시 시작 패치는 결과 id 를 비운다 (새 판은 새 결과 페이지)', () => {
    expect(RESET_ROOM_PATCH.result_id).toBeNull();
    expect(planReset(['a'], null).roomPatch.result_id).toBeNull();
  });
});

describe('normalizeName / isNameTaken', () => {
  it('공백 정리 + 소문자', () => {
    expect(normalizeName(' 지호 ')).toBe('지호');
    expect(normalizeName('JiHo')).toBe('jiho');
    expect(normalizeName('a \t  b')).toBe('a b');
    expect(normalizeName('   ')).toBe('');
  });
  it('내 행은 제외하고 다른 사람과 겹치면 true', () => {
    const ps = [{ id: 'a', name: '지호' }, { id: 'b', name: 'Jo  Ann' }];
    expect(isNameTaken(' 지호 ', ps, 'b')).toBe(true);
    expect(isNameTaken('jo ann', ps, 'a')).toBe(true);
    expect(isNameTaken('지호', ps, 'a')).toBe(false);
    expect(isNameTaken('다른', ps, 'a')).toBe(false);
    expect(isNameTaken('  ', ps, 'a')).toBe(false);
  });
});

describe('submissionState (round_submissions 기준 제출 현황)', () => {
  const ids = ['t', 'a', 'b', 'c'];
  it('아무도 안 냈으면: 오프라인 빼고 전원 기다림, 공개 불가', () => {
    const s = submissionState('t', ids, new Set(), []);
    expect([...s.required].sort()).toEqual(['a', 'b', 'c', 't']);
    expect(s.notSubmitted).toEqual(ids);
    expect(s.submittedRequired).toBe(0);
    expect(s.everyone).toBe(false);
    expect(s.targetDone).toBe(false);
  });
  it('대상자가 냈는지는 제출 목록으로 안다 (방장도 남의 선택은 못 본다)', () => {
    const s = submissionState('t', ids, new Set(), ['t', 'a']);
    expect(s.targetDone).toBe(true);
    expect(s.submittedRequired).toBe(2);
    expect(s.notSubmitted).toEqual(['b', 'c']);
    expect(s.everyone).toBe(false);
  });
  it('오프라인 참여자는 기다리지 않지만 대상자는 오프라인이어도 필수', () => {
    const s = submissionState('t', ids, new Set(['c', 't']), ['a', 'b']);
    expect([...s.required].sort()).toEqual(['a', 'b', 't']);
    expect(s.everyone).toBe(false); // 대상자 t 가 안 냈다
    expect(s.goneNotSubmitted).toEqual(['c']);
    const ok = submissionState('t', ids, new Set(['c']), ['t', 'a', 'b']);
    expect(ok.everyone).toBe(true);
    expect(ok.submittedRequired).toBe(3);
    expect(ok.goneNotSubmitted).toEqual(['c']);
  });
  it('방에 없는 대상자(나감/목록 밖)면 공개 불가', () => {
    expect(submissionState('x', ids, new Set(), ['a', 'b', 'c', 't']).everyone).toBe(false);
  });
});

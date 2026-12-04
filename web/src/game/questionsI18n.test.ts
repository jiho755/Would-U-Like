import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computeAwards } from './awards';
import {
  _resetPackCache, getPackSync, getQuestion, getQuestionAsync, levelLabel, loadPack, mergeOverlay, packLabel,
} from './questions';
import { buildResultSnapshot, localizeSnapshot } from './resultSnapshot';
import type { Answer, Player, Question } from './types';
import { _resetLang, setLang } from '../i18n';
import { FREE_PACKS } from '../billing/catalog';

// 유료 팩은 서버에서만 받는다 (questions.test.ts 에서 확인). 여기서는 번들에 든 무료 팩만 쓴다.
vi.mock('../api', () => ({ ensureApi: async () => { throw new Error('no api in this test'); } }));

beforeEach(() => {
  _resetPackCache();
  _resetLang();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
});

const Q = (id: string, a = '가', b = '나'): Question => ({ id, pack: 'x', level: 1, a, b, followWrong: '왜?', followTarget: '정말?' });

describe('mergeOverlay (영어 덮어쓰기)', () => {
  const base = [Q('x-001', '가1', '나1'), Q('x-002', '가2', '나2'), Q('x-003', '가3', '나3')];
  it('id 로 맞춰 a/b/follow 를 덮고 pack/level 은 원본을 유지한다', () => {
    const out = mergeOverlay(base, [{ id: 'x-002', a: 'A2', b: 'B2', followWrong: 'W2', followTarget: 'T2' }]);
    expect(out[1]).toEqual({ id: 'x-002', pack: 'x', level: 1, a: 'A2', b: 'B2', followWrong: 'W2', followTarget: 'T2' });
    expect(out.map((q) => q.id)).toEqual(['x-001', 'x-002', 'x-003']); // 순서/개수 그대로
  });
  it('번역이 없는 id 와 비어 있는 필드는 한국어로 대체', () => {
    const out = mergeOverlay(base, [{ id: 'x-001', a: 'A1', b: '  ', followWrong: '', followTarget: 'T1' }]);
    expect(out[0]).toMatchObject({ a: 'A1', b: '나1', followWrong: '왜?', followTarget: 'T1' });
    expect(out[2]).toBe(base[2]);
  });
  it('덮어쓰기가 없거나 깨졌으면 원본', () => {
    expect(mergeOverlay(base, null)).toEqual(base);
    expect(mergeOverlay(base, undefined)).toEqual(base);
    expect(mergeOverlay(base, [])).toEqual(base);
    expect(mergeOverlay(base, 'oops' as unknown as [])).toEqual(base);
  });
});

describe('언어별 팩 로더', () => {
  it('영어 팩은 한국어와 id/순서/pack/level 이 같고 문구는 비어 있지 않다 (번역 파일이 없으면 한국어)', async () => {
    for (const id of FREE_PACKS) {
      const ko = await loadPack(id, 'ko');
      const en = await loadPack(id, 'en');
      expect(en.map((q) => q.id)).toEqual(ko.map((q) => q.id));
      en.forEach((q, i) => {
        expect(q.pack).toBe(ko[i].pack);
        expect(q.level).toBe(ko[i].level);
        for (const f of ['a', 'b', 'followWrong', 'followTarget'] as const) expect(q[f].trim(), `${q.id}.${f}`).not.toBe('');
      });
    }
  });
  it('언어마다 따로 캐시한다 (영어를 읽어도 한국어 조회는 그대로)', async () => {
    const en = await loadPack('daily', 'en');
    expect(getPackSync('daily', 'en')).toBe(en);
    expect(getPackSync('daily', 'ko')).toBeNull();
    const ko = await loadPack('daily', 'ko');
    expect(getQuestion('daily-001', 'ko')).toBe(ko[0]);
    expect(getQuestion('daily-001', 'en')?.id).toBe('daily-001');
  });
  it('현재 언어를 따른다 (기본값)', async () => {
    setLang('en');
    const en = await loadPack('daily');
    expect(getPackSync('daily')).toBe(en);
    expect(getPackSync('daily', 'ko')).toBeNull();
    setLang('ko');
    expect(getPackSync('daily')).toBeNull();
  });
  it('없는 팩은 빈 배열', async () => {
    expect(await loadPack('nope', 'en')).toEqual([]);
  });
  it('팩/수위 라벨', () => {
    expect(packLabel('daily', 'ko')).toBe('일상');
    expect(packLabel('daily', 'en')).toBe('Everyday');
    expect(packLabel('couple', 'en')).toBe('Couples');
    expect(packLabel('mystery', 'en')).toBe('mystery');
    expect(levelLabel(1, 'en')).toBe('Mild');
    expect(levelLabel(2, 'en')).toBe('Medium');
    expect(levelLabel(3, 'en')).toBe('Spicy');
    expect(levelLabel(3, 'ko')).toBe('매운맛');
    expect(levelLabel(9, 'en')).toBe('');
  });
});

describe('결과 스냅샷 재번역', () => {
  const P = (id: string, score: number): Player => ({ room_code: 'ABCD', id, name: id.toUpperCase(), score });
  const ans = (key: string, player_id: string, choice: 'A' | 'B'): Answer => ({ room_code: 'ABCD', round_key: key, player_id, choice });
  const players = [P('a', 2), P('b', 1)];
  const answers = [ans('0-0', 'a', 'B'), ans('0-0', 'b', 'B')];
  const room = { pack_id: 'daily', level: 2, per_target: 1 };
  const labels = { packLabel: (id: string) => packLabel(id, 'ko'), levelLabel: (l: number) => levelLabel(l, 'ko') };
  const koQ = (id: string | null) => (id ? Q(id, '한글에이', '한글비') : null);

  async function koSnapshot() {
    const aw = computeAwards({ target_order: ['a', 'b'], round_questions: { '0-0': 'daily-001' } }, players, answers, koQ);
    return buildResultSnapshot(aw, room, new Date('2026-12-04T00:00:00Z'), labels);
  }

  it('스냅샷에 lang 과 questionId 가 들어간다', async () => {
    const s = await koSnapshot();
    expect(s.lang).toBe('ko');
    expect(s.highlights[0].questionId).toBe('daily-001');
  });
  it('같은 언어(또는 lang 없는 옛 스냅샷은 ko)면 저장된 문구 그대로', async () => {
    const s = await koSnapshot();
    expect(await localizeSnapshot(s, 'ko')).toBe(s);
    const { lang: _lang, ...old } = s;
    void _lang;
    expect(await localizeSnapshot(old, 'ko')).toBe(old);
  });
  it('다른 언어면 라벨과 질문 문구를 그 언어로 바꾼다 (이름은 그대로)', async () => {
    const s = await koSnapshot();
    const en = await localizeSnapshot(s, 'en');
    const q = await getQuestionAsync('daily-001', 'en');
    expect(en.lang).toBe('en');
    expect(en.appName).toBe('Nipick Naepick');
    expect(en.packLabel).toBe('Everyday');
    expect(en.levelLabel).toBe('Medium');
    expect(en.winner.names).toEqual(s.winner.names);
    expect(en.ranking).toEqual(s.ranking);
    expect(en.highlights[0].label).toBe(en.highlights[0].kind === 'fooled' ? 'Fooled everyone' : 'Perfect telepathy');
    expect(en.highlights[0]).toMatchObject({ a: q!.a, b: q!.b, choiceText: q!.b, targetName: s.highlights[0].targetName });
    // 원본은 건드리지 않는다
    expect(s.highlights[0].a).toBe('한글에이');
    // 영어로 저장된 스냅샷을 한국어로 볼 때
    const back = await localizeSnapshot(en, 'ko');
    expect(back.packLabel).toBe('일상');
    expect(back.highlights[0].label).toBe(s.highlights[0].label);
  });
  it('questionId 가 없거나 모르는 질문이면 문구는 저장된 그대로, 라벨만 번역', async () => {
    const s = await koSnapshot();
    const noId = { ...s, highlights: s.highlights.map(({ questionId: _q, ...h }) => { void _q; return h; }) };
    const a = await localizeSnapshot(noId, 'en');
    expect(a.highlights[0].a).toBe('한글에이');
    expect(a.highlights[0].label).toMatch(/Fooled|telepathy/);
    const unknown = { ...s, highlights: s.highlights.map((h) => ({ ...h, questionId: 'nope-999' })) };
    const b = await localizeSnapshot(unknown, 'en');
    expect(b.highlights[0].a).toBe('한글에이');
  });
  it('모르는 팩이면 저장된 팩 라벨을 유지', async () => {
    const s = { ...(await koSnapshot()), packId: 'mystery', packLabel: '수수께끼' };
    expect((await localizeSnapshot(s, 'en')).packLabel).toBe('수수께끼');
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import {
  PACK_IDS, _resetPackCache, getPackSync, getQuestion, getQuestionAsync, loadAllQuestions, loadPack, loadPacksFor, packOfId, subscribePacks,
} from './questions';

beforeEach(() => _resetPackCache());

describe('팩 로더/캐시', () => {
  it('팩 목록은 데이터를 읽지 않고 안다', () => {
    expect(PACK_IDS).toEqual(['daily', 'friends', 'work', 'family', 'church', 'couple']);
  });
  it('질문 id 에서 팩 id', () => {
    expect(packOfId('daily-001')).toBe('daily');
    expect(packOfId('church-120')).toBe('church');
  });
  it('읽기 전에는 동기 조회가 null, 읽은 뒤에는 바로 나온다', async () => {
    expect(getPackSync('daily')).toBeNull();
    expect(getQuestion('daily-001')).toBeNull();
    const list = await loadPack('daily');
    expect(list.length).toBeGreaterThan(100);
    expect(getPackSync('daily')).toBe(list);
    expect(getQuestion('daily-001')?.id).toBe('daily-001');
    expect(getQuestion('work-001')).toBeNull(); // 다른 팩은 읽지 않았다
  });
  it('같은 팩을 동시에 불러도 같은 결과(한 번만 읽음)', async () => {
    const [a, b] = await Promise.all([loadPack('work'), loadPack('work')]);
    expect(a).toBe(b);
    expect(await loadPack('work')).toBe(a);
  });
  it('없는 팩은 빈 배열, null id 는 null', async () => {
    expect(await loadPack('nope')).toEqual([]);
    expect(await getQuestionAsync(null)).toBeNull();
    expect(await getQuestionAsync('nope-001')).toBeNull();
  });
  it('getQuestionAsync 는 해당 팩만 읽는다', async () => {
    const q = await getQuestionAsync('couple-010');
    expect(q?.pack).toBe('couple');
    expect(getPackSync('couple')).not.toBeNull();
    expect(getPackSync('daily')).toBeNull();
  });
  it('여러 팩/질문 id 로 한꺼번에, 읽힐 때 구독자에게 알린다', async () => {
    let n = 0;
    const off = subscribePacks(() => { n++; });
    await loadPacksFor(['daily'], ['family-001', null]);
    off();
    expect(n).toBe(2);
    expect(getPackSync('family')).not.toBeNull();
  });
  it('모든 질문의 id 는 접두사 = 팩', async () => {
    const all = await loadAllQuestions();
    expect(all.length).toBe(721);
    for (const q of all) expect(packOfId(q.id)).toBe(q.pack);
  });
});

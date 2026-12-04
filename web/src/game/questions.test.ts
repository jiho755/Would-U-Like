import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PACK_IDS, _resetPackCache, getPackContext, getPackSync, getQuestion, getQuestionAsync, loadAllQuestions, loadPack, loadPacksFor, packOfId,
  remoteToQuestions, setPackContext, subscribePacks,
} from './questions';
import { ApiError } from '../api/GameApi';
import { mockPackQuestions } from '../api/mockApi';
import type { PackContext, RemoteQ } from './types';
import { _resetLang, setLang } from '../i18n';

/** 서버(get_pack)를 흉내: 팩마다 가짜 질문을 주고, locked 에 든 팩은 pack_locked 로 거절. 호출은 기록한다 */
const server = {
  locked: new Set<string>(),
  calls: [] as { pack: string; ctx?: PackContext }[],
  override: null as null | ((pack: string) => RemoteQ[]),
};
vi.mock('../api', () => ({
  ensureApi: async () => ({
    getPack: async (pack: string, ctx?: PackContext) => {
      server.calls.push({ pack, ctx });
      await Promise.resolve();
      if (server.locked.has(pack)) throw new ApiError('pack_locked', 'locked');
      return server.override ? server.override(pack) : mockPackQuestions(pack);
    },
  }),
}));

beforeEach(() => {
  _resetPackCache();
  _resetLang();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  server.locked.clear();
  server.calls.length = 0;
  server.override = null;
});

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
    const [a, b] = await Promise.all([loadPack('daily'), loadPack('daily')]);
    expect(a).toBe(b);
    expect(await loadPack('daily')).toBe(a);
  });
  it('없는 팩은 빈 배열, null id 는 null', async () => {
    expect(await loadPack('nope')).toEqual([]);
    expect(await getQuestionAsync(null)).toBeNull();
    expect(await getQuestionAsync('nope-001')).toBeNull();
    expect(server.calls).toEqual([]); // 모르는 팩은 서버에 묻지 않는다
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
  it('번들(무료) 질문의 id 는 접두사 = 팩', async () => {
    const all = await loadAllQuestions();
    expect(all.length).toBe(120);
    expect(server.calls).toEqual([]); // 무료 팩은 서버를 쓰지 않는다
    for (const q of all) expect(packOfId(q.id)).toBe(q.pack);
  });
});

describe('유료 팩 원격 로딩', () => {
  it('daily 는 번들에서, 유료 팩은 get_pack 으로 받는다', async () => {
    await loadPack('daily');
    expect(server.calls).toEqual([]);
    const friends = await loadPack('friends');
    expect(server.calls.map((c) => c.pack)).toEqual(['friends']);
    expect(friends).toHaveLength(30);
    expect(friends[0]).toMatchObject({ id: 'friends-001', pack: 'friends', level: 1, a: 'friends 001 에이' });
    expect(getQuestion('friends-002')?.level).toBe(2);
  });
  it('한 번 받으면 캐시하고, 동시 호출은 한 번만 받는다', async () => {
    const [a, b] = await Promise.all([loadPack('work'), loadPack('work')]);
    expect(a).toBe(b);
    await loadPack('work');
    expect(server.calls).toHaveLength(1);
  });
  it('ko/en 을 한 번에 받아 두고 언어별로 합성한다 (언어를 바꿔도 다시 받지 않는다)', async () => {
    const ko = await loadPack('church', 'ko');
    const en = await loadPack('church', 'en');
    expect(server.calls).toHaveLength(1);
    expect(ko[0].a).toBe('church 001 에이');
    expect(en[0].a).toBe('church 001 A');
    expect(en.map((q) => q.id)).toEqual(ko.map((q) => q.id));
    setLang('en');
    expect(getPackSync('church')).toBe(en);
    expect(getQuestion('church-003')?.b).toBe('church 003 B');
  });
  it('영어가 없거나 비어 있으면 그 필드는 한국어', () => {
    const rows: RemoteQ[] = [
      { id: 'x-001', level: 2, ko: { a: '가', b: '나', followWrong: '왜', followTarget: '정말' }, en: null },
      { id: 'x-002', level: 3, ko: { a: '가2', b: '나2', followWrong: '왜2', followTarget: '정말2' }, en: { a: 'A2', b: ' ', followWrong: 'W2', followTarget: '' } },
    ];
    const en = remoteToQuestions('x', rows, 'en');
    expect(en[0]).toMatchObject({ a: '가', level: 2 });
    expect(en[1]).toMatchObject({ a: 'A2', b: '나2', followWrong: 'W2', followTarget: '정말2', level: 3, pack: 'x' });
    expect(remoteToQuestions('x', rows, 'ko')[1].a).toBe('가2');
  });
  it('컨텍스트(방 코드/TV 열쇠)를 서버에 보낸다', async () => {
    expect(getPackContext()).toBeNull();
    setPackContext({ code: 'ABCD', key: 'k1' });
    expect(getPackContext()).toEqual({ code: 'ABCD', key: 'k1' });
    await loadPack('family');
    expect(server.calls[0]).toEqual({ pack: 'family', ctx: { code: 'ABCD', key: 'k1' } });
    setPackContext(null);
    await loadPack('couple');
    expect(server.calls[1].ctx).toBeUndefined();
  });
  it('거절되면 pack_locked 로 reject 하고 캐시하지 않는다 (나중에 열리면 받아진다)', async () => {
    server.locked.add('couple');
    await expect(loadPack('couple')).rejects.toMatchObject({ code: 'pack_locked' });
    expect(getPackSync('couple')).toBeNull();
    await expect(getQuestionAsync('couple-001')).rejects.toMatchObject({ code: 'pack_locked' });
    server.locked.clear();
    expect((await loadPack('couple')).length).toBe(30);
    expect(server.calls.filter((c) => c.pack === 'couple')).toHaveLength(3);
  });
  it('이상한 수위는 보통(2)으로', () => {
    const rows = [{ id: 'x-001', level: 9, ko: { a: 'a', b: 'b', followWrong: 'w', followTarget: 't' }, en: null }] as RemoteQ[];
    expect(remoteToQuestions('x', rows, 'ko')[0].level).toBe(2);
  });
});

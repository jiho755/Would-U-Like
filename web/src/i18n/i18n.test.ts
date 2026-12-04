import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LANG_KEY, _resetLang, detectLang, getLang, plural, resolveInitialLang, setLang, subscribeLang, t, tIn, tp } from './index';
import { ko } from './ko';
import { en } from './en';
import { formatDate } from '../formatDate';
import { shareText } from '../game/resultSnapshot';

function fakeStorage(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
    _m: m,
  };
}

beforeEach(() => { _resetLang(); });
afterEach(() => { vi.unstubAllGlobals(); _resetLang(); });

describe('언어 감지', () => {
  it('ko* 가 하나라도 있으면 ko, 없으면 en', () => {
    expect(detectLang({ languages: ['ko-KR', 'en-US'] })).toBe('ko');
    expect(detectLang({ languages: ['en-US', 'ko'] })).toBe('ko');
    expect(detectLang({ languages: ['en-US', 'ja'] })).toBe('en');
    expect(detectLang({ languages: ['fr'] })).toBe('en');
    expect(detectLang({ language: 'ko-KR' })).toBe('ko');
    expect(detectLang({ language: 'de-DE' })).toBe('en');
  });
  it('navigator 정보가 없으면 ko', () => {
    expect(detectLang(null)).toBe('ko');
    expect(detectLang(undefined)).toBe('ko');
    expect(detectLang({})).toBe('ko');
  });
  it('window 가 없는 환경(vitest node)에서는 항상 ko', () => {
    vi.stubGlobal('navigator', { languages: ['en-US'] });
    expect(resolveInitialLang()).toBe('ko');
  });
  it('브라우저에서는 저장값 → 브라우저 언어 순서', () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { languages: ['en-US'] });
    vi.stubGlobal('localStorage', fakeStorage());
    expect(resolveInitialLang()).toBe('en');
    vi.stubGlobal('localStorage', fakeStorage({ [LANG_KEY]: 'ko' }));
    expect(resolveInitialLang()).toBe('ko');
    vi.stubGlobal('localStorage', fakeStorage({ [LANG_KEY]: 'xx' })); // 잘못된 저장값은 무시
    expect(resolveInitialLang()).toBe('en');
  });
  it('localStorage 가 막혀 있어도 던지지 않는다', () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { languages: ['en'] });
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } });
    expect(resolveInitialLang()).toBe('en');
    expect(() => setLang('ko')).not.toThrow();
    expect(getLang()).toBe('ko');
  });
});

describe('저장/구독', () => {
  it('setLang 은 wul:lang 에 저장하고 구독자에게 알린다', () => {
    const st = fakeStorage();
    vi.stubGlobal('localStorage', st);
    expect(getLang()).toBe('ko');
    const fn = vi.fn();
    const off = subscribeLang(fn);
    setLang('en');
    expect(getLang()).toBe('en');
    expect(st._m.get(LANG_KEY)).toBe('en');
    expect(fn).toHaveBeenCalledTimes(1);
    setLang('en'); // 같은 값이면 알리지 않는다
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    setLang('ko');
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it('저장된 언어로 다시 시작한다 (새로고침)', () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { languages: ['ko-KR'] });
    vi.stubGlobal('localStorage', fakeStorage());
    setLang('en');
    _resetLang(); // 새로고침처럼 메모리 상태만 버린다
    expect(getLang()).toBe('en');
  });
  it('document 가 있으면 lang/title 을 갱신한다', () => {
    const doc = { documentElement: { lang: '' }, title: '' };
    vi.stubGlobal('document', doc);
    vi.stubGlobal('localStorage', fakeStorage());
    setLang('en');
    expect(doc.documentElement.lang).toBe('en');
    expect(doc.title).toBe(en['brand.name']);
    setLang('ko');
    expect(doc.documentElement.lang).toBe('ko');
    expect(doc.title).toBe(ko['brand.name']);
  });
});

describe('t / tp / plural', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', fakeStorage()); });
  it('{name} 치환, 없는 변수는 그대로', () => {
    setLang('ko');
    expect(t('home.resume', { code: 'ABCD' })).toBe('진행 중인 방 ABCD로 돌아가기');
    expect(t('home.resume')).toBe('진행 중인 방 {code}로 돌아가기');
    setLang('en');
    expect(t('home.resume', { code: 'ABCD' })).toBe('Back to your room ABCD');
    expect(t('confirm.kick', { name: 'Mina' })).toBe('Remove Mina? They can rejoin with the same code.');
  });
  it('같은 변수를 여러 번 써도 모두 치환 / 숫자도 가능', () => {
    expect(tIn('en', 'join.progress', { q: 2, perTarget: 3, t: 1, targets: 4 })).toBe('Question 2/3 · Picker 1/4');
  });
  it('영어 복수형은 1 에서만 단수', () => {
    setLang('en');
    expect(tp('join.playersTitle', 1)).toBe('1 player');
    expect(tp('join.playersTitle', 0)).toBe('0 players');
    expect(tp('join.playersTitle', 5)).toBe('5 players');
    expect(tp('common.points', 1)).toBe('1 pt');
    expect(tp('common.points', 3)).toBe('3 pts');
    expect(plural(1, 'a', 'b')).toBe('a');
    expect(plural(2, 'a', 'b')).toBe('b');
  });
  it('한국어는 항상 같은 형태', () => {
    setLang('ko');
    expect(tp('join.playersTitle', 1)).toBe('참여자 1명');
    expect(tp('common.points', 3)).toBe('3점');
    expect(plural(1, 'a', 'b')).toBe('b');
  });
  it('en 이 비어 있는 키는 한국어로 대체', () => {
    setLang('en');
    const saved = en['home.create'];
    (en as Record<string, string>)['home.create'] = '';
    try { expect(t('home.create')).toBe(ko['home.create']); } finally { (en as Record<string, string>)['home.create'] = saved; }
  });
});

describe('사전 완전성', () => {
  const koKeys = Object.keys(ko).sort();
  const vars = (s: string) => new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));

  it('en 은 ko 와 키가 같다 (순서도 같다)', () => {
    expect(Object.keys(en)).toEqual(Object.keys(ko));
    expect(Object.keys(en).sort()).toEqual(koKeys);
  });
  it('en 값은 비어 있지 않고 한글이 없다 (언어 이름 lang.ko 만 예외)', () => {
    for (const [k, v] of Object.entries(en)) {
      expect(v.trim(), k).not.toBe('');
      if (k === 'lang.ko') continue;
      expect(v, k).not.toMatch(/[가-힣]/);
    }
  });
  it('ko 값도 비어 있지 않다', () => {
    for (const [k, v] of Object.entries(ko)) expect(v.trim(), k).not.toBe('');
  });
  it('en 의 {변수} 는 ko 에 있는 것만 쓴다 (복수 단수형은 {n} 을 생략할 수 있다)', () => {
    for (const k of koKeys) {
      const kv = vars((ko as Record<string, string>)[k]);
      const ev = vars((en as Record<string, string>)[k]);
      for (const x of ev) expect(kv.has(x), `${k}: {${x}} 는 ko 에 없다`).toBe(true);
      if (!k.endsWith('_one')) for (const x of kv) expect(ev.has(x), `${k}: {${x}} 가 en 에 없다`).toBe(true);
    }
  });
  it('복수형 키는 _one/_other 쌍으로 있다', () => {
    for (const k of koKeys) {
      if (k.endsWith('_one')) expect(koKeys).toContain(k.replace(/_one$/, '_other'));
      if (k.endsWith('_other')) expect(koKeys).toContain(k.replace(/_other$/, '_one'));
    }
  });
  it('가이드 항목 키가 빠짐없이 이어져 있다', () => {
    for (let n = 0; n <= 9; n++) {
      expect(koKeys).toContain(`guide.s${n}.title`);
      expect(koKeys).toContain(`guide.s${n}.i0`);
    }
  });
});

describe('언어별 날짜/공유 문구', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', fakeStorage()); });
  it('formatDate: ko 2026.12.04 / en Dec 4, 2026', () => {
    const d = new Date(2026, 11, 4);
    setLang('ko');
    expect(formatDate(d)).toBe('2026.12.04');
    setLang('en');
    expect(formatDate(d)).toBe('Dec 4, 2026');
  });
  it('shareText 는 현재 언어로', () => {
    setLang('en');
    const w = (names: string[], co = false) => shareText({ appName: 'Nipick Naepick', winner: { names, coWinner: co, noWinner: names.length === 0 } });
    expect(w(['Mina'])).toBe('Nipick Naepick results: the one who knows you best is Mina!');
    expect(w(['Mina', 'Joon'], true)).toContain('tied for 1st: Mina, Joon!');
    expect(w([])).toContain("don't know each other yet");
  });
});

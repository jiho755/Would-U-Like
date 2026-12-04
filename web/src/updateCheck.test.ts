import { describe, expect, it } from 'vitest';
import { entryHash, extractEntryPath, isHomeRoute, shouldReload } from './updateCheck';

const html = (src: string) =>
  `<html><head><script type="module" crossorigin src="${src}"></script></head></html>`;

describe('extractEntryPath', () => {
  it('엔트리 스크립트 경로를 추출', () => {
    expect(extractEntryPath(html('/nipickneapick_01/assets/index-Ab1_-x.js'))).toBe('assets/index-Ab1_-x.js');
    expect(extractEntryPath(html('./assets/index-abc.js'))).toBe('assets/index-abc.js');
  });
  it('없으면 null', () => {
    expect(extractEntryPath('<html></html>')).toBeNull();
    expect(extractEntryPath(html('./assets/other-abc.js'))).toBeNull();
  });
});

describe('entryHash', () => {
  it('해시만 반환', () => expect(entryHash('assets/index-abc.js')).toBe('abc'));
});

describe('isHomeRoute', () => {
  it('홈만 true', () => {
    for (const h of ['', '#', '#/']) expect(isHomeRoute(h)).toBe(true);
    for (const h of ['#/room/1', '#/play']) expect(isHomeRoute(h)).toBe(false);
  });
});

describe('shouldReload', () => {
  const a = 'assets/index-old.js';
  const b = 'assets/index-new.js';
  it('다르면 true', () => expect(shouldReload(a, b, null)).toBe(true));
  it('같으면 false', () => expect(shouldReload(a, a, null)).toBe(false));
  it('이미 그 해시로 시도했으면 false (루프 가드)', () =>
    expect(shouldReload(a, b, 'new')).toBe(false));
  it('다른 해시로 시도한 적 있으면 true', () => expect(shouldReload(a, b, 'older')).toBe(true));
  it('정보 없으면 false', () => {
    expect(shouldReload(a, null, null)).toBe(false);
    expect(shouldReload(null, b, null)).toBe(false);
  });
});

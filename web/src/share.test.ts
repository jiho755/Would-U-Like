import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';

// Share는 프록시 플러그인이라 spyOn이 안 돼서 모듈째 목킹
const shareMock = vi.hoisted(() => vi.fn());
vi.mock('@capacitor/share', () => ({ Share: { share: shareMock } }));
import { joinUrl, resultUrl, shareInvite, shareResult, shareTv, tvUrl } from './share';

const setLoc = (search = '') =>
  vi.stubGlobal('window', { location: { origin: 'https://x.test', pathname: '/app/', search } });

describe('joinUrl', () => {
  it('origin+pathname 기준 #/j/CODE', () => {
    expect(joinUrl('ABCD', { origin: 'https://x.test', pathname: '/app/', search: '' })).toBe('https://x.test/app/#/j/ABCD');
  });
  it('mock 쿼리 유지, 다른 쿼리는 버림', () => {
    expect(joinUrl('ABCD', { origin: 'http://l', pathname: '/', search: '?mock=1&a=2' })).toBe('http://l/?mock=1#/j/ABCD');
  });
});

describe('joinUrl (네이티브 앱)', () => {
  afterEach(() => vi.restoreAllMocks());
  it('localhost 대신 공개 웹 주소 기준, mock 쿼리 무시', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    expect(joinUrl('ABCD', { origin: 'https://localhost', pathname: '/', search: '?mock=1' })).toBe(
      'https://jiho755.github.io/nipickneapick_01/#/j/ABCD',
    );
  });
});

describe('shareInvite', () => {
  const writeText = vi.fn();
  const execCommand = vi.fn();
  const nav = (share?: unknown, clip = true) =>
    vi.stubGlobal('navigator', { share, clipboard: clip ? { writeText } : undefined });
  beforeEach(() => {
    setLoc();
    writeText.mockReset();
    execCommand.mockReset();
    const ta = { setAttribute() {}, select() {}, style: {} as Record<string, string>, value: '' };
    vi.stubGlobal('document', {
      createElement: () => ta,
      body: { appendChild() {}, removeChild() {} },
      execCommand,
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('share 성공 → shared, 올바른 payload', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    nav(share);
    expect(await shareInvite('ABCD')).toBe('shared');
    expect(share).toHaveBeenCalledWith({ title: '니픽내픽', text: '니픽내픽 같이 해요! 방 코드 ABCD', url: 'https://x.test/app/#/j/ABCD' });
    expect(writeText).not.toHaveBeenCalled();
  });
  it('AbortError 는 조용히 무시 (복사 안 함)', async () => {
    nav(vi.fn().mockRejectedValue(new DOMException('x', 'AbortError')));
    expect(await shareInvite('ABCD')).toBe('shared');
    expect(writeText).not.toHaveBeenCalled();
  });
  it('share 없음 → 클립보드 복사', async () => {
    nav(undefined);
    writeText.mockResolvedValue(undefined);
    expect(await shareInvite('ABCD')).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('https://x.test/app/#/j/ABCD');
  });
  it('share 실패(AbortError 아님) → 복사', async () => {
    nav(vi.fn().mockRejectedValue(new Error('boom')));
    writeText.mockResolvedValue(undefined);
    expect(await shareInvite('ABCD')).toBe('copied');
  });
  it('clipboard 실패 → execCommand 대체', async () => {
    nav(undefined);
    writeText.mockRejectedValue(new Error('denied'));
    execCommand.mockReturnValue(true);
    expect(await shareInvite('ABCD')).toBe('copied');
    expect(execCommand).toHaveBeenCalledWith('copy');
  });
  it('둘 다 실패 → failed', async () => {
    nav(undefined, false);
    execCommand.mockReturnValue(false);
    expect(await shareInvite('ABCD')).toBe('failed');
  });
});

describe('shareInvite (네이티브 앱)', () => {
  afterEach(() => vi.restoreAllMocks());
  const native = () => {
    setLoc();
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'isPluginAvailable').mockReturnValue(true);
  };
  it('시스템 공유 시트(Capacitor Share)로 공개 웹 주소를 공유', async () => {
    native();
    const spy = shareMock.mockResolvedValue({});
    vi.stubGlobal('navigator', {});
    expect(await shareInvite('ABCD')).toBe('shared');
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://jiho755.github.io/nipickneapick_01/#/j/ABCD' }));
  });
  it('공유 시트를 닫으면 조용히 무시', async () => {
    native();
    shareMock.mockRejectedValue(new Error('Share canceled'));
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await shareInvite('ABCD')).toBe('shared');
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe('resultUrl', () => {
  afterEach(() => vi.restoreAllMocks());
  it('웹: 현재 주소 기준 #/r/ID (mock 쿼리 유지)', () => {
    expect(resultUrl('abc', { origin: 'https://x.test', pathname: '/app/', search: '' })).toBe('https://x.test/app/#/r/abc');
    expect(resultUrl('abc', { origin: 'http://l', pathname: '/', search: '?mock=1' })).toBe('http://l/?mock=1#/r/abc');
  });
  it('네이티브: 공개 웹 주소', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    expect(resultUrl('abc', { origin: 'https://localhost', pathname: '/', search: '' })).toBe('https://jiho755.github.io/nipickneapick_01/#/r/abc');
  });
});

describe('tvUrl / shareTv', () => {
  afterEach(() => vi.restoreAllMocks());
  it('웹: 현재 주소 기준 #/tv/CODE?k=KEY (mock 쿼리 유지)', () => {
    expect(tvUrl('ABCD', 'k3y', { origin: 'https://x.test', pathname: '/app/', search: '' })).toBe('https://x.test/app/#/tv/ABCD?k=k3y');
    expect(tvUrl('ABCD', 'k3y', { origin: 'http://l', pathname: '/', search: '?mock=1&away=3000' })).toBe('http://l/?mock=1#/tv/ABCD?k=k3y');
  });
  it('열쇠는 주소용으로 인코딩한다', () => {
    expect(tvUrl('ABCD', 'a b&c', { origin: 'https://x.test', pathname: '/', search: '' })).toBe('https://x.test/#/tv/ABCD?k=a%20b%26c');
  });
  it('네이티브: 공개 웹 주소, 공유창은 TV 주소를 넘긴다', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'isPluginAvailable').mockReturnValue(true);
    setLoc();
    shareMock.mockReset();
    shareMock.mockResolvedValue(undefined);
    expect(tvUrl('ABCD', 'k3y')).toBe('https://jiho755.github.io/nipickneapick_01/#/tv/ABCD?k=k3y');
    expect(await shareTv('ABCD', 'k3y')).toBe('shared');
    expect(shareMock).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://jiho755.github.io/nipickneapick_01/#/tv/ABCD?k=k3y' }));
    vi.unstubAllGlobals();
  });
});

describe('shareResult', () => {
  const writeText = vi.fn();
  const winner = { appName: '니픽내픽', winner: { names: ['가나'], coWinner: false, noWinner: false } };
  beforeEach(() => {
    setLoc();
    shareMock.mockReset();
    writeText.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('웹: navigator.share 에 링크(title/text/url)를 넘기고 파일은 안 넘긴다', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { share, clipboard: { writeText } });
    expect(await shareResult('abc', winner)).toBe('shared');
    expect(share).toHaveBeenCalledWith({
      title: '니픽내픽', text: '니픽내픽 결과: 너 마음 제일 잘 아는 사람은 가나!', url: 'https://x.test/app/#/r/abc',
    });
    expect(writeText).not.toHaveBeenCalled();
  });
  it('사용자가 공유창을 닫으면(AbortError) 오류도 복사도 아니다', async () => {
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'AbortError' }));
    vi.stubGlobal('navigator', { share, clipboard: { writeText } });
    expect(await shareResult('abc', winner)).toBe('shared');
    expect(writeText).not.toHaveBeenCalled();
  });
  it('Web Share 가 없으면 링크를 복사한다', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await shareResult('abc', winner)).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('https://x.test/app/#/r/abc');
  });
  it('네이티브: Capacitor Share 로 링크를 공유한다', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'isPluginAvailable').mockReturnValue(true);
    shareMock.mockResolvedValue(undefined);
    vi.stubGlobal('navigator', {});
    expect(await shareResult('abc', winner)).toBe('shared');
    expect(shareMock).toHaveBeenCalledWith({
      title: '니픽내픽', text: '니픽내픽 결과: 너 마음 제일 잘 아는 사람은 가나!',
      url: 'https://jiho755.github.io/nipickneapick_01/#/r/abc', dialogTitle: '결과 공유',
    });
  });
});

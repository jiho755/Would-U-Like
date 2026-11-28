import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';

// Share는 프록시 플러그인이라 spyOn이 안 돼서 모듈째 목킹
const shareMock = vi.hoisted(() => vi.fn());
vi.mock('@capacitor/share', () => ({ Share: { share: shareMock } }));
import { joinUrl, shareInvite } from './share';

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
      'https://jiho755.github.io/Would-U-Like/#/j/ABCD',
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
    expect(share).toHaveBeenCalledWith({ title: '우쥬라익', text: '우쥬라익 같이 해요! 방 코드 ABCD', url: 'https://x.test/app/#/j/ABCD' });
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
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://jiho755.github.io/Would-U-Like/#/j/ABCD' }));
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

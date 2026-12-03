import { describe, expect, it } from 'vitest';
import { buildChromeIntentUrl, buildExternalOpenUrl, buildFileName, buildKakaoOpenUrl, detectSaveEnv } from './saveImage';

const KAKAO_ANDROID = 'Mozilla/5.0 (Linux; Android 13; SM-S918N Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36 KAKAOTALK 10.4.3';
const KAKAO_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.4.3';
const NAVER = 'Mozilla/5.0 (Linux; Android 13; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 NAVER(inapp; search; 1000; 12.0.0)';
const SAMSUNG = 'Mozilla/5.0 (Linux; Android 13; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36';
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const IOS_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15';
const DESKTOP_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const INSTAGRAM = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0.0.0';
const FACEBOOK = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/440.0.0.0;]';
const LINE = 'Mozilla/5.0 (Linux; Android 13; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 Line/13.0.0';

describe('detectSaveEnv', () => {
  it('카카오톡 (안드로이드/iOS)', () => {
    expect(detectSaveEnv(KAKAO_ANDROID, 'Linux armv8l', 5)).toEqual({ os: 'android', inApp: 'kakao' });
    expect(detectSaveEnv(KAKAO_IOS, 'iPhone', 5)).toEqual({ os: 'ios', inApp: 'kakao' });
  });
  it('네이버/인스타/페이스북/라인 인앱', () => {
    expect(detectSaveEnv(NAVER, 'Linux armv8l', 5)).toEqual({ os: 'android', inApp: 'naver' });
    expect(detectSaveEnv(INSTAGRAM, 'iPhone', 5)).toEqual({ os: 'ios', inApp: 'instagram' });
    expect(detectSaveEnv(FACEBOOK, 'Linux armv8l', 5)).toEqual({ os: 'android', inApp: 'facebook' });
    expect(detectSaveEnv(LINE, 'Linux armv8l', 5)).toEqual({ os: 'android', inApp: 'line' });
  });
  it('삼성 인터넷 / 안드로이드 크롬은 일반 안드로이드 브라우저', () => {
    expect(detectSaveEnv(SAMSUNG, 'Linux armv8l', 5)).toEqual({ os: 'android', inApp: null });
    expect(detectSaveEnv(CHROME_ANDROID, 'Linux armv8l', 5)).toEqual({ os: 'android', inApp: null });
  });
  it('iOS 사파리, 데스크톱 모드 아이패드', () => {
    expect(detectSaveEnv(IOS_SAFARI, 'iPhone', 5)).toEqual({ os: 'ios', inApp: null });
    expect(detectSaveEnv(IPAD_DESKTOP, 'MacIntel', 5)).toEqual({ os: 'ios', inApp: null });
  });
  it('데스크톱 (터치 없는 맥 포함)', () => {
    expect(detectSaveEnv(DESKTOP_CHROME, 'Win32', 0)).toEqual({ os: 'desktop', inApp: null });
    expect(detectSaveEnv(IPAD_DESKTOP, 'MacIntel', 0)).toEqual({ os: 'desktop', inApp: null });
  });
});

describe('buildFileName', () => {
  it('nipick-result-YYYYMMDD-HHmm.png (ASCII)', () => {
    const n = buildFileName(new Date(2026, 11, 3, 9, 5));
    expect(n).toBe('nipick-result-20261203-0905.png');
    expect(n).toMatch(/^[\x20-\x7e]+$/);
  });
});

describe('외부 브라우저 열기 주소', () => {
  const href = 'https://example.com/would-u-like/?a=1#/r/abc123defg';
  it('카카오: kakaotalk://web/openExternal', () => {
    expect(buildKakaoOpenUrl(href)).toBe(`kakaotalk://web/openExternal?url=${encodeURIComponent(href)}`);
  });
  it('크롬 intent: 해시 라우트를 주소 안에 두고 #Intent 는 맨 끝', () => {
    const u = buildChromeIntentUrl(href);
    expect(u).toBe('intent://example.com/would-u-like/?a=1#/r/abc123defg#Intent;scheme=https;package=com.android.chrome;end');
    expect(u.lastIndexOf('#')).toBe(u.indexOf('#Intent;'));
  });
  it('환경별 선택', () => {
    expect(buildExternalOpenUrl({ os: 'android', inApp: 'kakao' }, href)).toMatch(/^kakaotalk:/);
    expect(buildExternalOpenUrl({ os: 'ios', inApp: 'kakao' }, href)).toMatch(/^kakaotalk:/);
    expect(buildExternalOpenUrl({ os: 'android', inApp: 'naver' }, href)).toMatch(/^intent:\/\//);
    expect(buildExternalOpenUrl({ os: 'ios', inApp: 'instagram' }, href)).toBeNull();
    expect(buildExternalOpenUrl({ os: 'android', inApp: null }, href)).toBeNull();
  });
});

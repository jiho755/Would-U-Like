import { Capacitor } from '@capacitor/core';
import { appName } from './brand';
import { t } from './i18n';
import { shareText, type ShareTextInput } from './game/resultSnapshot';

export type ShareResult = 'shared' | 'copied' | 'failed';

export const DEFAULT_PUBLIC_WEB_URL = 'https://jiho755.github.io/nipickneapick_01/';

/** 참여자가 여는 공개 웹 주소. 앱(WebView)은 https://localhost 라서 이 주소를 대신 쓴다 */
function publicWebUrl(): string {
  const v = (import.meta.env?.VITE_PUBLIC_WEB_URL as string | undefined)?.trim();
  return v || DEFAULT_PUBLIC_WEB_URL;
}

/** 참여자 주소 (QR·공유·복사 공통). 네이티브 앱이면 항상 공개 웹 주소, 웹이면 현재 주소(mock 모드면 ?mock=1 유지) */
export function joinUrl(code: string, loc: Pick<Location, 'origin' | 'pathname' | 'search'> = window.location): string {
  if (Capacitor.isNativePlatform()) return `${publicWebUrl()}#/j/${code}`;
  const mock = new URLSearchParams(loc.search).has('mock') ? '?mock=1' : '';
  return `${loc.origin}${loc.pathname}${mock}#/j/${code}`;
}

/** 클립보드 복사. 실패하면 임시 textarea + execCommand 로 대체 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 아래 대체 수단으로 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** 시스템 공유 시트(앱: Capacitor Share, 웹: Web Share) 우선, 안 되면 링크 복사. 공유창을 닫은 경우는 조용히 무시 */
async function shareVia(url: string, text: string, dialogTitle: string): Promise<ShareResult> {
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Share')) {
    try {
      const { Share } = await import('@capacitor/share');
      await Share.share({ title: appName(), text, url, dialogTitle });
      return 'shared';
    } catch (e) {
      // 사용자가 공유 시트를 닫으면 'Share canceled' 류 오류가 온다
      if (e instanceof Error && /cancel/i.test(e.message)) return 'shared';
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: appName(), text, url });
      return 'shared';
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return 'shared';
    }
  }
  return (await copyText(url)) ? 'copied' : 'failed';
}

export const shareInvite = (code: string): Promise<ShareResult> =>
  shareVia(joinUrl(code), t('share.invite', { app: appName(), code }), t('share.inviteTitle'));

export const copyInvite = (code: string): Promise<boolean> => copyText(joinUrl(code));

/** 결과 페이지 주소. 네이티브 앱이면 공개 웹 주소, 웹이면 현재 주소(mock 모드면 ?mock=1 유지) */
export function resultUrl(id: string, loc: Pick<Location, 'origin' | 'pathname' | 'search'> = window.location): string {
  if (Capacitor.isNativePlatform()) return `${publicWebUrl()}#/r/${id}`;
  const mock = new URLSearchParams(loc.search).has('mock') ? '?mock=1' : '';
  return `${loc.origin}${loc.pathname}${mock}#/r/${id}`;
}

/**
 * 결과 "링크" 공유 (이미지 아님). 시스템 공유 시트 우선, 안 되면 링크 복사.
 * 'shared' 공유창을 열었거나 닫음 / 'copied' 링크를 복사함 / 'failed' 복사도 못 함
 */
export const shareResult = (id: string, winner: ShareTextInput): Promise<ShareResult> =>
  shareVia(resultUrl(id), shareText(winner), t('share.resultTitle'));

/**
 * TV(큰 화면) 주소: #/tv/<코드>?k=<display_key>. 태블릿·TV·노트북 브라우저에서 열면 방 멤버가 아니어도 읽기 전용으로 보인다.
 * 네이티브 앱이면 공개 웹 주소, 웹이면 현재 주소(mock 모드면 ?mock=1 유지).
 */
export function tvUrl(code: string, key: string, loc: Pick<Location, 'origin' | 'pathname' | 'search'> = window.location): string {
  const hash = `#/tv/${code}?k=${encodeURIComponent(key)}`;
  if (Capacitor.isNativePlatform()) return `${publicWebUrl()}${hash}`;
  const mock = new URLSearchParams(loc.search).has('mock') ? '?mock=1' : '';
  return `${loc.origin}${loc.pathname}${mock}${hash}`;
}

export const shareTv = (code: string, key: string): Promise<ShareResult> =>
  shareVia(tvUrl(code, key), t('share.tv', { app: appName(), code }), t('share.tvTitle'));

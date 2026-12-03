import { Capacitor } from '@capacitor/core';
import { APP_NAME } from './brand';
import { shareText, type ShareTextInput } from './game/resultSnapshot';

export type ShareResult = 'shared' | 'copied' | 'failed';

export const DEFAULT_PUBLIC_WEB_URL = 'https://jiho755.github.io/Would-U-Like/';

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

/**
 * 공유창 우선, 안 되면 복사. 공유창을 닫은 경우는 조용히 무시.
 * - 안드로이드 앱(WebView)은 navigator.share가 없어서 Capacitor Share 플러그인(시스템 공유 시트)을 쓴다.
 * - 웹은 Web Share API.
 */
export async function shareInvite(code: string): Promise<ShareResult> {
  const url = joinUrl(code);
  const text = `${APP_NAME} 같이 해요! 방 코드 ${code}`;
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Share')) {
    try {
      const { Share } = await import('@capacitor/share');
      await Share.share({ title: APP_NAME, text, url, dialogTitle: '초대 링크 공유' });
      return 'shared';
    } catch (e) {
      // 사용자가 공유 시트를 닫으면 'Share canceled' 류 오류가 온다
      if (e instanceof Error && /cancel/i.test(e.message)) return 'shared';
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: APP_NAME, text, url });
      return 'shared';
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return 'shared';
    }
  }
  return (await copyText(url)) ? 'copied' : 'failed';
}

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
export async function shareResult(id: string, winner: ShareTextInput): Promise<ShareResult> {
  const url = resultUrl(id);
  const text = shareText(winner);
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Share')) {
    try {
      const { Share } = await import('@capacitor/share');
      await Share.share({ title: APP_NAME, text, url, dialogTitle: '결과 공유' });
      return 'shared';
    } catch (e) {
      if (e instanceof Error && /cancel/i.test(e.message)) return 'shared';
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: APP_NAME, text, url });
      return 'shared';
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return 'shared';
    }
  }
  return (await copyText(url)) ? 'copied' : 'failed';
}

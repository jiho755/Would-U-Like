import { useEffect } from 'react';
import { Capacitor } from '@capacitor/core';

type WakeLockSentinelLike = { release(): Promise<void>; addEventListener?(t: 'release', cb: () => void): void };
type WakeLockNav = { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } };

/**
 * 화면을 켜 둔다. 반환값을 부르면 해제.
 * - 앱(Capacitor): KeepAwake 플러그인 (예전 APK처럼 플러그인이 없으면 웹 방식으로)
 * - 웹: Screen Wake Lock API. 탭이 다시 보이면 다시 잡는다. 지원 안 하면 아무것도 안 한다.
 * 절대 던지지 않는다.
 */
export function keepScreenAwake(): () => void {
  let stopped = false;
  let native = false;
  let sentinel: WakeLockSentinelLike | null = null;
  let onVisible: (() => void) | null = null;

  const startWeb = () => {
    try {
      const wl = (navigator as unknown as WakeLockNav).wakeLock;
      if (!wl || typeof document === 'undefined') return;
      const acquire = async () => {
        if (stopped || sentinel || document.visibilityState !== 'visible') return;
        try {
          const s = await wl.request('screen');
          if (stopped) { void s.release().catch(() => {}); return; }
          sentinel = s;
          s.addEventListener?.('release', () => { if (sentinel === s) sentinel = null; });
        } catch { /* 배터리 절약 모드 등으로 거절될 수 있다 */ }
      };
      onVisible = () => { if (document.visibilityState === 'visible') void acquire(); };
      document.addEventListener('visibilitychange', onVisible);
      void acquire();
    } catch { /* 지원 안 함 */ }
  };

  let nativeP: Promise<{ keepAwake(): Promise<void>; allowSleep(): Promise<void> }> | null = null;
  let nativeOk = false;
  try { nativeOk = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('KeepAwake'); } catch { /* 웹으로 */ }
  if (nativeOk) {
    native = true;
    // 플러그인은 네이티브일 때만 받는다
    nativeP = import('@capacitor-community/keep-awake').then((m) => m.KeepAwake);
    nativeP.then((k) => k.keepAwake()).catch(() => {
      // 플러그인 호출이 실패하면 웹 방식으로 대신한다
      native = false;
      if (!stopped) startWeb();
    });
  } else {
    startWeb();
  }

  return () => {
    stopped = true;
    if (onVisible && typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    if (sentinel) { void sentinel.release().catch(() => {}); sentinel = null; }
    if (native && nativeP) void nativeP.then((k) => k.allowSleep()).catch(() => {});
  };
}

/** 컴포넌트가 떠 있는 동안 화면을 켜 둔다 */
export function useKeepAwake(): void {
  useEffect(() => keepScreenAwake(), []);
}

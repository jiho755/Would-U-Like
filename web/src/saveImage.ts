import { Capacitor, registerPlugin } from '@capacitor/core';
import { t } from './i18n';

/** 기기 갤러리에 저장하는 로컬 네이티브 플러그인 (android/.../GallerySaverPlugin.java) */
interface GallerySaverPlugin {
  saveImage(opts: { base64: string; fileName: string; album: string }): Promise<{ uri: string }>;
}
const GallerySaver = registerPlugin<GallerySaverPlugin>('GallerySaver');

/** 갤러리 앨범 이름 (사전의 save.album) */
export const albumName = (): string => t('save.album');

export type InApp = 'kakao' | 'naver' | 'instagram' | 'facebook' | 'line';
export interface SaveEnv {
  os: 'android' | 'ios' | 'desktop';
  /** 파일 내려받기가 안 되는 앱 안 브라우저면 어떤 앱인지 */
  inApp: InApp | null;
}

/** UA 로 저장 환경을 판단한다 (순수) */
export function detectSaveEnv(ua: string, platform = '', maxTouchPoints = 0): SaveEnv {
  let inApp: InApp | null = null;
  if (/KAKAOTALK/i.test(ua)) inApp = 'kakao';
  else if (/NAVER\(inapp/i.test(ua)) inApp = 'naver';
  else if (/Instagram/i.test(ua)) inApp = 'instagram';
  else if (/FBAN|FBAV/.test(ua)) inApp = 'facebook';
  else if (/\bLine\//i.test(ua)) inApp = 'line';
  const ios = /iPhone|iPad|iPod/.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
  const os = ios ? 'ios' : /Android/i.test(ua) ? 'android' : 'desktop';
  return { os, inApp };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** nipick-result-YYYYMMDD-HHmm.png (ASCII 만) */
export function buildFileName(d: Date): string {
  return `nipick-result-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.png`;
}

/** 카카오톡 인앱 → 기본 브라우저로 열기 */
export function buildKakaoOpenUrl(href: string): string {
  return `kakaotalk://web/openExternal?url=${encodeURIComponent(href)}`;
}

/**
 * 안드로이드 인앱 → 크롬으로 열기 (intent URL).
 * 해시 라우트(#/r/..)는 주소 일부로 그대로 두고, 마지막 '#Intent;' 만 intent 구분자로 쓴다.
 */
export function buildChromeIntentUrl(href: string): string {
  const u = new URL(href);
  return `intent://${u.host}${u.pathname}${u.search}${u.hash}#Intent;scheme=${u.protocol.replace(':', '')};package=com.android.chrome;end`;
}

/** 인앱 브라우저에서 "다른 브라우저로 열기" 주소 (없으면 null) */
export function buildExternalOpenUrl(env: SaveEnv, href: string): string | null {
  if (env.inApp === 'kakao') return buildKakaoOpenUrl(href);
  if (env.os === 'android' && env.inApp) return buildChromeIntentUrl(href);
  return null;
}

export type SaveResult =
  | { status: 'saved'; message: string }
  | { status: 'cancelled' }
  | { status: 'panel'; dataUrl: string; message: string; externalUrl: string | null }
  | { status: 'failed'; message: string };

export const msgLongPress = (): string => t('save.longPress');
const fail = (): string => t('save.failed');

const isCancel = (e: unknown) =>
  e instanceof Error && (e.name === 'AbortError' || /cancel/i.test(e.message));

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });

const dataUrlBase64 = (dataUrl: string) => dataUrl.slice(dataUrl.indexOf(',') + 1);

async function panel(blob: Blob, env: SaveEnv): Promise<SaveResult> {
  const dataUrl = await blobToDataUrl(blob); // blob: 주소는 인앱 브라우저에서 길게 눌러 저장이 안 되는 경우가 있어 data: 로
  return { status: 'panel', dataUrl, message: msgLongPress(), externalUrl: buildExternalOpenUrl(env, location.href) };
}

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // 바로 revoke 하면 다운로드가 끊길 수 있다
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * 결과 카드 PNG 저장. 절대 던지지 않는다. 환경별 전략:
 * - 앱(네이티브): GallerySaver 로 갤러리에 직접 저장 (플러그인이 없는 예전 APK 면 공유 창)
 * - 인앱 브라우저(카카오톡 등): 내려받기 대신 이미지를 화면에 띄워 길게 눌러 저장
 * - iOS: 공유 창의 '이미지 저장' (안 되면 길게 눌러 저장)
 * - 안드로이드 브라우저/데스크톱: 내려받기
 */
export async function saveCardImage(source: Blob, fileName: string): Promise<SaveResult> {
  const blob = source.type === 'image/png' ? source : new Blob([source], { type: 'image/png' });
  const env = detectSaveEnv(navigator.userAgent, navigator.platform, navigator.maxTouchPoints);
  try {
    if (Capacitor.isNativePlatform()) {
      if (Capacitor.isPluginAvailable('GallerySaver')) {
        try {
          const base64 = dataUrlBase64(await blobToDataUrl(blob));
          await GallerySaver.saveImage({ base64, fileName, album: albumName() });
          return { status: 'saved', message: t('save.gallery', { album: albumName() }) };
        } catch (e) {
          return { status: 'failed', message: e instanceof Error && e.message ? e.message : fail() };
        }
      }
      // 예전 APK: 캐시에 쓰고 공유 창
      try {
        const data = dataUrlBase64(await blobToDataUrl(blob));
        const [{ Share }, { Directory, Filesystem }] = await Promise.all([import('@capacitor/share'), import('@capacitor/filesystem')]);
        const { uri } = await Filesystem.writeFile({ path: fileName, data, directory: Directory.Cache });
        await Share.share({ files: [uri], dialogTitle: t('save.shareTitle') });
        return { status: 'saved', message: t('save.androidShare') };
      } catch (e) {
        return isCancel(e) ? { status: 'cancelled' } : await panel(blob, env);
      }
    }

    if (env.inApp) return await panel(blob, env);

    if (env.os === 'ios') {
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      const file = new File([blob], fileName, { type: 'image/png' });
      if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
        try {
          await nav.share({ files: [file] });
          return { status: 'saved', message: t('save.iosShare') };
        } catch (e) {
          if (isCancel(e)) return { status: 'cancelled' };
        }
      }
      return await panel(blob, env);
    }

    if (env.os === 'android') {
      try {
        download(blob, fileName);
        return { status: 'saved', message: t('save.androidDownload') };
      } catch {
        return await panel(blob, env);
      }
    }

    download(blob, fileName);
    return { status: 'saved', message: t('save.downloaded') };
  } catch {
    return { status: 'failed', message: fail() };
  }
}

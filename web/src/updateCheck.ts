// 자동 업데이트 확인: GitHub Pages 의 index.html 은 max-age=600 으로 캐시되므로,
// 배포 직후에도 구버전이 최대 10분간 보일 수 있다. 캐시를 우회해 최신 index.html 의
// 엔트리 스크립트 해시를 비교하고, 다르면 쿼리를 붙여 문서를 다시 받아온다.

const ENTRY_RE = /assets\/index-[\w-]+\.js/;
const GUARD_KEY = 'wul:updateTried';

/** HTML 문자열에서 엔트리 스크립트 경로(assets/index-<hash>.js)를 추출. 없으면 null. */
export function extractEntryPath(html: string): string | null {
  const tags = html.match(/<script\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (!/type\s*=\s*["']module["']/i.test(tag)) continue;
    const src = tag.match(/src\s*=\s*["']([^"']+)["']/i)?.[1];
    const m = src?.match(ENTRY_RE);
    if (m) return m[0];
  }
  return null;
}

/** 경로에서 해시 부분만 추출 (assets/index-abc.js -> abc). */
export function entryHash(path: string): string {
  return path.replace(/^.*assets\/index-/, '').replace(/\.js$/, '');
}

/** 홈 화면(해시 라우트가 비어 있거나 '#', '#/')인지. */
export function isHomeRoute(hash: string): boolean {
  return hash === '' || hash === '#' || hash === '#/';
}

/**
 * 새로고침할지 결정. 최신 경로를 못 찾았거나, 현재와 같거나,
 * 이미 같은 해시로 시도했는데도 구버전이면(CDN 지연) false.
 */
export function shouldReload(
  currentPath: string | null,
  latestPath: string | null,
  triedHash: string | null,
): boolean {
  if (!latestPath || !currentPath) return false;
  if (latestPath === currentPath) return false;
  if (triedHash && triedHash === entryHash(latestPath)) return false;
  return true;
}

function currentEntryPath(): string | null {
  const scripts = document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]');
  for (const s of Array.from(scripts)) {
    const m = (s.getAttribute('src') ?? '').match(ENTRY_RE);
    if (m) return m[0];
  }
  return null;
}

async function check(): Promise<void> {
  try {
    if (!isHomeRoute(location.hash)) return;
    const base = location.href.split('#')[0].split('?')[0];
    const res = await fetch(new URL('index.html', base).toString() + '?t=' + Date.now(), {
      cache: 'no-store',
    });
    if (!res.ok) return;
    const latest = extractEntryPath(await res.text());
    const current = currentEntryPath();
    let tried: string | null = null;
    try {
      tried = sessionStorage.getItem(GUARD_KEY);
    } catch {
      /* 무시 */
    }
    if (!shouldReload(current, latest, tried)) return;
    const hash = entryHash(latest!);
    try {
      sessionStorage.setItem(GUARD_KEY, hash);
    } catch {
      return; // 가드를 저장할 수 없으면 무한 새로고침 위험이 있어 중단
    }
    location.replace(location.pathname + '?v=' + hash + location.hash);
  } catch {
    /* 네트워크/파싱 실패는 조용히 무시 */
  }
}

/** 렌더 이후 비동기로 호출. 개발/목(mock) 모드에서는 아무것도 하지 않는다. */
export function startUpdateCheck(): void {
  if (import.meta.env.DEV) return;
  if (new URLSearchParams(location.search).get('mock') === '1') return;
  void check();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check();
  });
}

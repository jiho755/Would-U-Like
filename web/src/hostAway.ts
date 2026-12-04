/**
 * 방장 넘기기 시간 규칙.
 * 서버(0008)는 host_seen_at 이 45초보다 오래됐을 때만 take_over_host 를 받아 준다. 방장 화면은 15초마다 host_heartbeat 를 보낸다.
 * mock 모드에서는 테스트가 오래 기다리지 않도록 URL 의 ?away=<ms> 로 줄일 수 있다 (하트비트는 그 1/3).
 */
export const HOST_AWAY_MS = 45_000;
export const HOST_HEARTBEAT_MS = 15_000;

const searchOf = () => (typeof window === 'undefined' ? '' : window.location.search);

function mockAway(search: string): number | null {
  const q = new URLSearchParams(search);
  if (!q.has('mock')) return null;
  const n = Number(q.get('away'));
  return Number.isFinite(n) && n >= 200 ? Math.min(Math.round(n), HOST_AWAY_MS) : null;
}

/** 이 시간(ms) 넘게 방장이 안 보이면 진행을 맡을 수 있다 */
export function hostAwayMs(search: string = searchOf()): number {
  return mockAway(search) ?? HOST_AWAY_MS;
}

/** 방장 화면이 하트비트를 보내는 간격(ms) */
export function hostHeartbeatMs(search: string = searchOf()): number {
  const m = mockAway(search);
  return m === null ? HOST_HEARTBEAT_MS : Math.max(100, Math.round(m / 3));
}

/**
 * 방장이 자리를 비웠다고 볼 수 있는지.
 * - 접속 상태가 동기화됐고 방장이 오프라인이어야 한다
 * - 오프라인이 된 지 awayMs 이상이거나, 서버에 적힌 마지막 신호(host_seen_at)가 awayMs 보다 오래됐다
 *   (host_seen_at 이 아직 새롭다면 아직 접속 중일 수 있으니 서버가 거절한다: 버튼을 보여주지 않는다)
 */
export function isHostAway(o: {
  synced: boolean;
  hostOffline: boolean;
  /** 오프라인으로 처음 보인 시각 (ms) 또는 null */
  offlineSince: number | null;
  hostSeenAt?: string | null;
  now: number;
  awayMs: number;
}): boolean {
  if (!o.synced || !o.hostOffline) return false;
  const seen = o.hostSeenAt ? Date.parse(o.hostSeenAt) : NaN;
  if (Number.isFinite(seen) && o.now - seen < o.awayMs) return false; // 서버 기준으로 아직 최근에 보였다
  if (o.offlineSince !== null && o.now - o.offlineSince >= o.awayMs) return true;
  return Number.isFinite(seen) && o.now - seen >= o.awayMs;
}

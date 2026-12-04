import { describe, expect, it } from 'vitest';
import { HOST_AWAY_MS, HOST_HEARTBEAT_MS, hostAwayMs, hostHeartbeatMs, isHostAway } from './hostAway';

describe('hostAwayMs / hostHeartbeatMs', () => {
  it('기본은 45초 / 15초', () => {
    expect(hostAwayMs('')).toBe(45_000);
    expect(hostHeartbeatMs('')).toBe(15_000);
    expect(HOST_AWAY_MS).toBe(45_000);
    expect(HOST_HEARTBEAT_MS).toBe(15_000);
  });
  it('?away= 는 mock 모드에서만, 45초를 넘기지 못한다', () => {
    expect(hostAwayMs('?away=3000')).toBe(45_000);
    expect(hostAwayMs('?mock=1&away=3000')).toBe(3000);
    expect(hostHeartbeatMs('?mock=1&away=3000')).toBe(1000);
    expect(hostAwayMs('?mock=1&away=999999')).toBe(45_000);
    expect(hostAwayMs('?mock=1&away=10')).toBe(45_000); // 너무 짧은 값은 무시
    expect(hostAwayMs('?mock=1&away=abc')).toBe(45_000);
  });
});

describe('isHostAway', () => {
  const base = { synced: true, hostOffline: true, offlineSince: 0, hostSeenAt: null as string | null, now: 50_000, awayMs: 45_000 };
  it('동기화 전이거나 방장이 접속 중이면 아니다', () => {
    expect(isHostAway({ ...base, synced: false })).toBe(false);
    expect(isHostAway({ ...base, hostOffline: false })).toBe(false);
  });
  it('오프라인이 된 지 awayMs 이상이면 자리 비움', () => {
    expect(isHostAway({ ...base, now: 44_999 })).toBe(false);
    expect(isHostAway({ ...base, now: 45_000 })).toBe(true);
  });
  it('서버에 적힌 마지막 신호가 아직 최근이면 아니다 (서버가 거절할 것)', () => {
    const seen = new Date(40_000).toISOString();
    expect(isHostAway({ ...base, hostSeenAt: seen, now: 60_000 })).toBe(false);
    expect(isHostAway({ ...base, hostSeenAt: seen, now: 85_000 })).toBe(true);
  });
  it('내가 늦게 들어와 오프라인 시작 시각을 모르더라도 마지막 신호가 오래됐으면 자리 비움', () => {
    const seen = new Date(1_000).toISOString();
    expect(isHostAway({ ...base, offlineSince: 40_000, hostSeenAt: seen, now: 50_000 })).toBe(true);
    expect(isHostAway({ ...base, offlineSince: 40_000, hostSeenAt: null, now: 50_000 })).toBe(false);
  });
});

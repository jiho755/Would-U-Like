import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HAPTIC_PATTERNS, MUTE_KEY, PLAYER_SOUNDS, _resetSfx, canPlay, haptic, isMuted, playSfx, setMuted, stopSfx, subscribeMuted,
} from './sfx';

const param = () => ({
  value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
});
const node = (extra: object = {}) => {
  const n: Record<string, unknown> = { connect: (x: unknown) => x, start: vi.fn(), stop: vi.fn(), ...extra };
  return n;
};

let created = 0;
let oscStarts = 0;
class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  sampleRate = 8000;
  destination = {};
  constructor() { created++; }
  resume = vi.fn(() => Promise.resolve());
  createGain() { return node({ gain: param() }); }
  createOscillator() { const o = node({ frequency: param(), type: 'sine' }); const s = o.start as () => void; o.start = () => { oscStarts++; s(); }; return o; }
  createBiquadFilter() { return node({ frequency: param(), Q: { value: 0 }, type: 'lowpass' }); }
  createBufferSource() { return node({ buffer: null }); }
  createBuffer(_c: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
}

const store = new Map<string, string>();
const vibrate = vi.fn();

beforeEach(() => {
  store.clear();
  created = 0;
  oscStarts = 0;
  vibrate.mockClear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('navigator', { vibrate });
  _resetSfx();
});
afterEach(() => vi.unstubAllGlobals());

describe('음소거 상태', () => {
  it('기본은 켜짐, 저장/복원된다', () => {
    expect(isMuted()).toBe(false);
    setMuted(true);
    expect(store.get(MUTE_KEY)).toBe('1');
    _resetSfx();
    expect(isMuted()).toBe(true); // localStorage 에서 복원
    setMuted(false);
    expect(store.get(MUTE_KEY)).toBe('0');
  });
  it('바뀌면 구독자에게 알린다', () => {
    const fn = vi.fn();
    const off = subscribeMuted(fn);
    setMuted(true);
    off();
    setMuted(false);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('소리', () => {
  it('켜져 있으면 재생하고 오디오 노드를 만든다', () => {
    expect(playSfx('correct', 'host')).toBe(true);
    expect(created).toBe(1);
    expect(oscStarts).toBeGreaterThan(0);
  });
  it('음소거면 AudioContext 를 만들지도, 재생하지도 않는다', () => {
    setMuted(true);
    for (const n of ['tap', 'deal', 'drumroll', 'reveal', 'correct', 'wrong', 'fanfare'] as const) expect(playSfx(n, 'host')).toBe(false);
    expect(created).toBe(0);
    expect(oscStarts).toBe(0);
  });
  it('참여자 폰은 tap/correct/wrong/fanfare 만', () => {
    expect([...PLAYER_SOUNDS].sort()).toEqual(['correct', 'fanfare', 'tap', 'wrong']);
    expect(canPlay('drumroll', 'player')).toBe(false);
    expect(canPlay('deal', 'player')).toBe(false);
    expect(canPlay('reveal', 'player')).toBe(false);
    expect(playSfx('drumroll', 'player')).toBe(false);
    expect(created).toBe(0);
    expect(playSfx('tap', 'player')).toBe(true);
    expect(canPlay('drumroll', 'host')).toBe(true);
  });
  it('모든 소리가 던지지 않고 재생된다 (드럼롤 포함)', () => {
    for (const n of ['tap', 'deal', 'drumroll', 'reveal', 'correct', 'wrong', 'fanfare'] as const) expect(() => playSfx(n, 'host')).not.toThrow();
    expect(() => stopSfx()).not.toThrow();
  });
  it('AudioContext 가 없으면 조용히 false', () => {
    vi.stubGlobal('AudioContext', undefined);
    _resetSfx();
    expect(playSfx('tap', 'host')).toBe(false);
  });
  it('AudioContext 생성이 던져도 효과는 실패로만 끝난다', () => {
    vi.stubGlobal('AudioContext', class { constructor() { throw new Error('nope'); } });
    _resetSfx();
    expect(playSfx('reveal', 'host')).toBe(false);
  });
});

describe('진동', () => {
  it('켜져 있으면 패턴대로 진동', () => {
    expect(haptic('target')).toBe(true);
    expect(vibrate).toHaveBeenCalledWith([60, 40, 60]);
    haptic('correct'); haptic('wrong'); haptic('winner');
    expect(vibrate.mock.calls.map((c) => c[0])).toEqual([
      HAPTIC_PATTERNS.target, [30, 40, 30], [120], [50, 50, 50, 50, 120],
    ]);
  });
  it('음소거면 진동도 없다', () => {
    setMuted(true);
    expect(haptic('winner')).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();
  });
  it('vibrate 미지원/예외여도 던지지 않는다', () => {
    vi.stubGlobal('navigator', {});
    expect(haptic('wrong')).toBe(false);
    vi.stubGlobal('navigator', { vibrate: () => { throw new Error('x'); } });
    expect(haptic('wrong')).toBe(false);
  });
});

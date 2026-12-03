/**
 * 효과음(Web Audio 합성, 파일 없음) + 진동. 전부 "있으면 좋은" 효과라서
 * - 어떤 경우에도 던지지 않고(try/catch), AudioContext 가 없으면 조용히 아무것도 안 한다.
 * - 음소거 하나로 소리·진동을 함께 끈다 (localStorage `wul:sfx:muted`).
 */

export type SfxName = 'tap' | 'deal' | 'drumroll' | 'reveal' | 'correct' | 'wrong' | 'fanfare';
export type SfxRole = 'host' | 'player';
export type HapticKind = 'target' | 'correct' | 'wrong' | 'winner';

export const MUTE_KEY = 'wul:sfx:muted';

/** 참여자 폰에서는 이 소리만 낸다 (북소리 등은 방장 화면 전용) */
export const PLAYER_SOUNDS: ReadonlySet<SfxName> = new Set<SfxName>(['tap', 'correct', 'wrong', 'fanfare']);

export const HAPTIC_PATTERNS: Record<HapticKind, number[]> = {
  target: [60, 40, 60],
  correct: [30, 40, 30],
  wrong: [120],
  winner: [50, 50, 50, 50, 120],
};

// ---- 음소거 상태 -----------------------------------------------------------

let mutedCache: boolean | null = null;
const muteListeners = new Set<() => void>();

export function isMuted(): boolean {
  if (mutedCache !== null) return mutedCache;
  try { mutedCache = localStorage.getItem(MUTE_KEY) === '1'; } catch { mutedCache = false; }
  return mutedCache;
}

export function setMuted(muted: boolean): void {
  mutedCache = muted;
  try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* 저장 불가여도 이번 세션은 적용 */ }
  if (muted) stopSfx();
  muteListeners.forEach((l) => l());
}

// 같은 브라우저의 다른 탭에서 바꾼 설정도 따라간다
try {
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (e) => {
      if (e.key !== MUTE_KEY) return;
      mutedCache = e.newValue === '1';
      if (mutedCache) stopSfx();
      muteListeners.forEach((l) => l());
    });
  }
} catch { /* 무시 */ }

export function subscribeMuted(fn: () => void): () => void {
  muteListeners.add(fn);
  return () => { muteListeners.delete(fn); };
}

/** 테스트용: 캐시/오디오 상태 초기화 */
export function _resetSfx(): void {
  mutedCache = null;
  ctx = null;
  master = null;
  noiseBuf = null;
  active.clear();
}

// ---- 오디오 컨텍스트 -------------------------------------------------------

type AudioCtor = new () => AudioContext;
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
const active = new Map<SfxName, GainNode>(); // 중간에 끊을 수 있는 소리(드럼롤)

function getCtx(): AudioContext | null {
  try {
    if (ctx) return ctx;
    const g = globalThis as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
    const Ctor = g.AudioContext ?? g.webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = 0.32; // 모임 자리에서 거슬리지 않게 낮게
    master.connect(ctx.destination);
    return ctx;
  } catch {
    ctx = null;
    return null;
  }
}

/** iOS 등은 사용자 동작 안에서 만들고 resume 해야 소리가 난다 */
export function unlockAudio(): void {
  try {
    const c = getCtx();
    if (c && c.state === 'suspended') void c.resume().catch(() => {});
  } catch { /* 무시 */ }
}

let unlockInstalled = false;
/** 첫 터치/클릭/키 입력에서 오디오를 깨운다 (한 번만 설치) */
export function installAudioUnlock(target: Pick<Document, 'addEventListener' | 'removeEventListener'> = document): void {
  if (unlockInstalled) return;
  unlockInstalled = true;
  const events = ['pointerdown', 'touchend', 'keydown'] as const;
  const handler = () => {
    unlockAudio();
    events.forEach((e) => target.removeEventListener(e, handler));
  };
  events.forEach((e) => target.addEventListener(e, handler, { passive: true } as AddEventListenerOptions));
}

function noise(c: AudioContext): AudioBuffer {
  if (noiseBuf) return noiseBuf;
  const len = c.sampleRate; // 1초
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  noiseBuf = buf;
  return buf;
}

// ---- 소리 부품 -------------------------------------------------------------

/** 음 하나: 부드러운 어택 + 지수 감쇠 */
function tone(c: AudioContext, out: AudioNode, o: { f: number; f2?: number; t: number; d: number; v: number; type?: OscillatorType }): void {
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.f, o.t);
  if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, o.t + o.d);
  g.gain.setValueAtTime(0.0001, o.t);
  g.gain.exponentialRampToValueAtTime(o.v, o.t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, o.t + o.d);
  osc.connect(g).connect(out);
  osc.start(o.t);
  osc.stop(o.t + o.d + 0.03);
}

/** 잡음 한 번: 필터를 거친 짧은 소리 (북 채/스웁/클릭) */
function burst(c: AudioContext, out: AudioNode, o: { t: number; d: number; v: number; type: BiquadFilterType; f: number; f2?: number; q?: number }): void {
  const src = c.createBufferSource();
  src.buffer = noise(c);
  const filt = c.createBiquadFilter();
  filt.type = o.type;
  filt.frequency.setValueAtTime(o.f, o.t);
  if (o.f2) filt.frequency.exponentialRampToValueAtTime(o.f2, o.t + o.d);
  filt.Q.value = o.q ?? 0.9;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, o.t);
  g.gain.exponentialRampToValueAtTime(o.v, o.t + Math.min(0.01, o.d / 3));
  g.gain.exponentialRampToValueAtTime(0.0001, o.t + o.d);
  src.connect(filt).connect(g).connect(out);
  src.start(o.t, Math.random() * 0.5);
  src.stop(o.t + o.d + 0.03);
}

const NOTE = { C5: 523.25, E5: 659.25, G5: 783.99, A5: 880, C6: 1046.5, E6: 1318.5 };

const RECIPES: Record<SfxName, (c: AudioContext, out: AudioNode, t: number) => void> = {
  // 카드 고르는 "착"
  tap(c, out, t) {
    burst(c, out, { t, d: 0.05, v: 0.7, type: 'bandpass', f: 2600, q: 1.2 });
    tone(c, out, { t, f: 520, f2: 260, d: 0.07, v: 0.35, type: 'triangle' });
  },
  // 카드 돌리는 부드러운 스윽
  deal(c, out, t) {
    burst(c, out, { t, d: 0.2, v: 0.45, type: 'bandpass', f: 900, f2: 3400, q: 0.8 });
    burst(c, out, { t: t + 0.09, d: 0.16, v: 0.3, type: 'bandpass', f: 1200, f2: 3800, q: 0.8 });
  },
  // 공개 직전 스네어 롤 (~1.2초, 점점 빨라지고 커짐)
  drumroll(c, out, t) {
    let at = 0;
    let gap = 0.1;
    while (at < 1.12) {
      const p = at / 1.12;
      burst(c, out, { t: t + at, d: 0.07, v: 0.22 + 0.7 * p, type: 'bandpass', f: 1700 + 900 * p, q: 0.7 });
      tone(c, out, { t: t + at, f: 190, f2: 120, d: 0.06, v: 0.12 + 0.2 * p, type: 'triangle' });
      at += gap;
      gap = Math.max(0.035, gap * 0.9);
    }
  },
  // 펑! 공개 순간의 타격
  reveal(c, out, t) {
    burst(c, out, { t, d: 0.16, v: 1, type: 'lowpass', f: 3500, f2: 300, q: 0.7 });
    tone(c, out, { t, f: 170, f2: 48, d: 0.32, v: 1, type: 'sine' });
    tone(c, out, { t: t + 0.02, f: NOTE.A5, d: 0.16, v: 0.25, type: 'triangle' });
  },
  // 맑은 두 음 "띵-동"
  correct(c, out, t) {
    tone(c, out, { t, f: NOTE.A5, d: 0.3, v: 0.6, type: 'sine' });
    tone(c, out, { t, f: NOTE.A5 * 2, d: 0.18, v: 0.12, type: 'sine' });
    tone(c, out, { t: t + 0.1, f: NOTE.E6, d: 0.42, v: 0.6, type: 'sine' });
    tone(c, out, { t: t + 0.1, f: NOTE.E6 * 2, d: 0.2, v: 0.1, type: 'sine' });
  },
  // 부드럽고 낮은 "뿌웁" (거슬리지 않게 사인파 + 낮은 음량)
  wrong(c, out, t) {
    tone(c, out, { t, f: 260, f2: 120, d: 0.34, v: 0.5, type: 'sine' });
    tone(c, out, { t, f: 130, f2: 70, d: 0.34, v: 0.25, type: 'triangle' });
  },
  // 우승 4음 짧은 팡파르
  fanfare(c, out, t) {
    const seq: Array<[number, number, number]> = [[NOTE.C5, 0, 0.16], [NOTE.E5, 0.13, 0.16], [NOTE.G5, 0.26, 0.16], [NOTE.C6, 0.39, 0.7]];
    for (const [f, at, d] of seq) {
      tone(c, out, { t: t + at, f, d, v: 0.5, type: 'triangle' });
      tone(c, out, { t: t + at, f: f * 2, d: d * 0.8, v: 0.12, type: 'sine' });
    }
  },
};

/** 방장 화면은 모두, 참여자 폰은 PLAYER_SOUNDS 만. 실제로 재생을 시작했으면 true */
export function canPlay(name: SfxName, role: SfxRole): boolean {
  if (isMuted()) return false;
  if (role === 'player' && !PLAYER_SOUNDS.has(name)) return false;
  return true;
}

export function playSfx(name: SfxName, role: SfxRole = 'host'): boolean {
  try {
    if (!canPlay(name, role)) return false;
    const c = getCtx();
    if (!c || !master) return false;
    if (c.state === 'suspended') void c.resume().catch(() => {});
    let out: AudioNode = master;
    if (name === 'drumroll') {
      stopSfx('drumroll');
      const g = c.createGain();
      g.connect(master);
      active.set('drumroll', g);
      out = g;
    }
    RECIPES[name](c, out, c.currentTime + 0.01);
    return true;
  } catch {
    return false;
  }
}

/** 재생 중인 소리 끊기 (이름이 없으면 전부). 지금은 드럼롤만 끊을 수 있다 */
export function stopSfx(name?: SfxName): void {
  try {
    for (const [n, g] of [...active]) {
      if (name && n !== name) continue;
      active.delete(n);
      const t = ctx?.currentTime ?? 0;
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.linearRampToValueAtTime(0, t + 0.03);
    }
  } catch { /* 무시 */ }
}

/** 진동 (지원하면). 음소거면 안 한다. 실제로 호출했으면 true */
export function haptic(kind: HapticKind): boolean {
  try {
    if (isMuted()) return false;
    const nav = globalThis.navigator as Navigator | undefined;
    if (!nav || typeof nav.vibrate !== 'function') return false;
    nav.vibrate(HAPTIC_PATTERNS[kind]);
    return true;
  } catch {
    return false;
  }
}

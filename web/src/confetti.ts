/** 색종이: canvas-confetti 는 처음 터뜨릴 때만 받는다. 모션 줄이기 설정이면 아무것도 안 한다. 절대 던지지 않는다. */

export type ConfettiKind = 'reveal' | 'winner';

const COLORS = ['#FFD54A', '#FF7A6B', '#9B7BFF', '#FFF3B0'];

export function prefersReducedMotion(): boolean {
  try { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

export async function fireConfetti(kind: ConfettiKind = 'reveal'): Promise<void> {
  try {
    if (prefersReducedMotion()) return;
    const { default: confetti } = await import('canvas-confetti');
    const base = { colors: COLORS, disableForReducedMotion: true, zIndex: 50, ticks: kind === 'winner' ? 220 : 160 };
    if (kind === 'reveal') {
      void confetti({ ...base, particleCount: 90, spread: 80, startVelocity: 45, origin: { x: 0.5, y: 0.65 } });
      return;
    }
    // 우승: 양쪽 아래에서 한 번씩 + 가운데 위에서 한 번 더
    void confetti({ ...base, particleCount: 80, angle: 60, spread: 65, startVelocity: 55, origin: { x: 0, y: 0.8 } });
    void confetti({ ...base, particleCount: 80, angle: 120, spread: 65, startVelocity: 55, origin: { x: 1, y: 0.8 } });
    setTimeout(() => { void confetti({ ...base, particleCount: 110, spread: 100, startVelocity: 38, origin: { x: 0.5, y: 0.3 } }); }, 260);
  } catch { /* 효과일 뿐 */ }
}

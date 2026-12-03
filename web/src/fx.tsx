import { useEffect, useRef, useState } from 'react';
import { fireConfetti, prefersReducedMotion } from './confetti';
import { haptic, playSfx, type HapticKind, type SfxName, type SfxRole } from './sfx';

/** 마운트될 때(또는 trigger 가 바뀔 때) 한 번 소리/진동을 낸다. 화면에는 아무것도 그리지 않는다 */
export function Cue({ trigger, sfx, role, vibrate }: { trigger: string; sfx?: SfxName; role: SfxRole; vibrate?: HapticKind }) {
  useEffect(() => {
    if (sfx) playSfx(sfx, role);
    if (vibrate && role === 'player') haptic(vibrate);
  }, [trigger]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** 종료 화면: 우승 연출 (소리 + 진동 + 색종이). celebrate=false 면 아무것도 안 한다 */
export function EndFx({ celebrate, role }: { celebrate: boolean; role: SfxRole }) {
  useEffect(() => {
    if (!celebrate) return;
    playSfx('fanfare', role);
    if (role === 'player') haptic('winner');
    void fireConfetti('winner');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * 숫자 세어 올라가기 (텍스트만 바뀌므로 레이아웃은 그대로).
 * from 이 있으면 거기서 시작, animate=false 인 동안은 from(없으면 to)을 보여주고 true 가 되면 to 까지 센다.
 * 모션 줄이기 설정이면 바로 to.
 */
export function CountUp({ from, to, animate = true, ms = 700 }: { from?: number; to: number; animate?: boolean; ms?: number }) {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? to : from ?? to));
  const cur = useRef(shown);
  cur.current = shown;
  useEffect(() => {
    if (!animate) return;
    const start = cur.current;
    if (start === to || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') { setShown(to); return; }
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      setShown(Math.round(start + (to - start) * easeOut(p)));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, animate, ms]);
  return <>{shown}</>;
}

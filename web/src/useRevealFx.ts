import { useCallback, useEffect, useRef, useState } from 'react';
import { fireConfetti, prefersReducedMotion } from './confetti';
import { playSfx, stopSfx, type SfxRole } from './sfx';
import type { Status } from './game/types';

/** 공개 뒤 카드가 흔들리며 뜸을 들이는 시간 (두 번째 탭으로 건너뛸 수 있다) */
export const SUSPENSE_MS = 800;

export interface RevealFx {
  /** 지금 카드가 흔들리는 중 (대상자의 선택·틀린 사람은 아직 숨긴다) */
  suspended: boolean;
  /** 공개 버튼을 누른 순간 (낙관적 화면 전환 직전) 호출 */
  start: () => void;
  /** 뜸 들이기 중단 (취소/실패) */
  cancel: () => void;
  /** 탭해서 건너뛰기 */
  skip: () => void;
  /** 공개 직전의 점수 (숫자 올라가기 연출의 시작값) */
  scoreBefore: Record<string, number> | undefined;
}

/**
 * 공개 서스펜스 연출 (화면 연출만. 공개 신호/점수는 바로 간다). 폰·TV 공통.
 * - start(): 공개를 누른 사람(방장 폰)이 부른다. choosing → reveal 로 바뀌는 걸 본 화면은 스스로 시작한다 (다른 폰·TV).
 * - 최대 SUSPENSE_MS(0.8초). 탭하면 바로 끝. 모션 줄이기 설정이면 뜸 없이 바로.
 * - role: 'host' (방장 폰·TV) 면 드럼롤·공개 효과음·색종이. 'player' 면 소리·색종이 없이 흔들림만 (playSfx 가 걸러 준다).
 */
export function useRevealFx(o: {
  status: Status | undefined;
  roundKey: string;
  role: SfxRole;
  /** 대상자 외 전원이 맞혔다 (색종이) */
  allCorrect: boolean;
  players: { id: string; score: number }[];
}): RevealFx {
  const { status, roundKey, role, allCorrect, players } = o;
  const [suspense, setSuspense] = useState<{ t0: number; skipped: boolean } | null>(null);
  const [before, setBefore] = useState<Record<string, number> | undefined>(undefined);
  const suspenseRef = useRef(suspense);
  suspenseRef.current = suspense;
  const playersRef = useRef(players);
  playersRef.current = players;
  const allCorrectRef = useRef(allCorrect);
  allCorrectRef.current = allCorrect;
  const [seen, setSeen] = useState<{ status?: Status; key: string }>({ status, key: roundKey });

  const begin = () => {
    setBefore(Object.fromEntries(playersRef.current.map((p) => [p.id, p.score])));
    setSuspense({ t0: Date.now(), skipped: prefersReducedMotion() });
  };
  const start = useCallback(() => {
    if (suspenseRef.current) return;
    begin();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 다른 사람이 공개했다: choosing → reveal 로 바뀌는 렌더에서 바로 뜸 들이기를 시작한다
  // (효과로 늦게 시작하면 뒤집힌 카드가 한 프레임 보였다가 흔들리는 깜빡임이 생긴다)
  if (seen.status !== status || seen.key !== roundKey) {
    setSeen({ status, key: roundKey });
    if (seen.status === 'choosing' && status === 'reveal' && seen.key === roundKey && !suspense) begin();
  }

  const cancel = useCallback(() => {
    stopSfx('drumroll');
    setSuspense(null);
  }, []);

  const skip = useCallback(() => {
    setSuspense((s) => {
      if (!s || s.skipped) return s;
      stopSfx('drumroll');
      return { ...s, skipped: true };
    });
  }, []);

  // 드럼롤은 뜸 들이기가 시작될 때 한 번 (모션 줄이기면 없음)
  const t0 = suspense?.t0;
  useEffect(() => {
    if (t0 !== undefined && !suspenseRef.current?.skipped) playSfx('drumroll', role);
  }, [t0, role]);

  useEffect(() => {
    if (!suspense) return;
    const end = () => { stopSfx('drumroll'); setSuspense(null); };
    let timer: ReturnType<typeof setTimeout>;
    if (status === 'reveal') {
      const wait = suspense.skipped ? 0 : Math.max(0, SUSPENSE_MS - (Date.now() - suspense.t0));
      timer = setTimeout(() => {
        end();
        playSfx('reveal', role);
        if (role === 'host' && allCorrectRef.current) void fireConfetti('reveal');
      }, wait);
    } else {
      timer = setTimeout(end, 4000); // 공개 신호가 안 오면(실패 등) 연출을 접는다
    }
    return () => clearTimeout(timer);
  }, [suspense, status, role]);
  useEffect(() => () => stopSfx('drumroll'), []);

  return { suspended: !!suspense && status === 'reveal', start, cancel, skip, scoreBefore: before };
}

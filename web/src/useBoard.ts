import { useEffect, useRef, useState } from 'react';
import { getApi } from './api';
import { ApiError } from './api/GameApi';
import { createBatcher } from './debounce';
import type { Board } from './game/types';

/** 신호가 몰려도 이 간격에 한 번만 다시 읽는다 */
export const BOARD_THROTTLE_MS = 300;
/** 신호를 놓쳤을 때를 위한 안전망 폴링 */
export const BOARD_POLL_MS = 4000;

export interface BoardState {
  /** undefined: 처음 읽는 중, null: 열쇠가 틀렸거나 방이 없음 (읽은 적이 있으면 방이 닫힘) */
  board: Board | null | undefined;
  /** 한 번이라도 정상적으로 읽었다 */
  everLoaded: boolean;
  error: string | null;
  /** 서버에 get_board 가 아직 없다 (마이그레이션 0008 전) */
  unsupported: boolean;
}

/**
 * TV(큰 화면) 읽기 전용 구독. 방 멤버가 아니어도 되고 로그인도 필요 없다.
 * 공개 Broadcast 채널 `game:{CODE}` 의 신호(방/제출/참여자)를 받을 때마다 get_board 를 다시 읽고 (300ms 에 한 번), 4초마다 한 번 더 읽는다.
 * 탭이 숨겨지면 폴링을 멈추고 다시 보이면 바로 한 번 읽는다.
 */
export function useBoard(code: string, key: string): BoardState {
  const [board, setBoard] = useState<Board | null | undefined>(undefined);
  const [everLoaded, setEverLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const api = getApi();
    let alive = true;
    const read = async () => {
      const my = ++seq.current;
      try {
        const b = await api.getBoard(code, key);
        if (!alive || my !== seq.current) return;
        setBoard(b);
        if (b) setEverLoaded(true);
        setError(null);
      } catch (e) {
        if (!alive || my !== seq.current) return;
        if (e instanceof ApiError && e.code === 'unsupported') setUnsupported(true);
        setError(e instanceof Error ? e.message : String(e));
        setBoard((prev) => (prev === undefined ? null : prev));
      }
    };
    const batcher = createBatcher<'read'>(() => { void read(); }, BOARD_THROTTLE_MS);
    void read();
    const unsub = api.subscribeSignals(code, () => batcher.add('read'));
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => { if (timer === undefined) timer = setInterval(() => void read(), BOARD_POLL_MS); };
    const stop = () => { if (timer !== undefined) clearInterval(timer); timer = undefined; };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop();
      else { void read(); start(); }
    };
    if (document.visibilityState !== 'hidden') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive = false;
      unsub();
      batcher.cancel();
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [code, key]);

  return { board, everLoaded, error, unsupported };
}

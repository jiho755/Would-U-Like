import { useEffect, useRef, useState } from 'react';
import { getApi } from './api';
import { computeAwards } from './game/awards';
import { getQuestion, levelLabel, loadPacksFor, packLabel } from './game/questions';
import { buildResultSnapshot } from './game/resultSnapshot';
import type { Room } from './game/types';

/**
 * 방장 화면에서만 쓴다. 방이 'ended' 가 되고 result_id 가 비어 있으면
 * 최신 참여자/답을 읽어 결과 스냅샷을 만들고(createResult), rooms.result_id 에 적어 참여자에게 알린다.
 * - ref 로 동시에 두 번 만들지 않는다 / result_id 가 이미 있으면 아무것도 안 한다
 * - 실패하면 4초 뒤 다시 시도, 저장하는 사이 "한 판 더"가 눌렸으면 result_id 를 적지 않는다
 */
export function useResultCreation(code: string, room: Room | null | undefined, applyRoom: (r: Room) => void): void {
  const working = useRef(false);
  const statusRef = useRef(room?.status);
  statusRef.current = room?.status;
  const roomRef = useRef(room);
  roomRef.current = room;
  const [tick, setTick] = useState(0);
  const status = room?.status;
  const resultId = room?.result_id;

  useEffect(() => {
    if (status !== 'ended' || resultId || working.current) return;
    working.current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        const api = getApi();
        const [players, all, cur] = await Promise.all([api.listPlayers(code), api.listAllAnswers(code), api.getRoom(code)]);
        const r = cur ?? roomRef.current;
        if (!r || r.status !== 'ended' || r.result_id) {
          if (r?.result_id) applyRoom(r);
          // 화면은 낙관적으로 먼저 'ended' 가 됐지만 서버 쓰기가 아직 안 닿았을 수 있다: 잠시 뒤 다시 본다
          else if (r && r.status !== 'ended' && statusRef.current === 'ended') timer = setTimeout(() => setTick((t) => t + 1), 800);
          return;
        }
        await loadPacksFor([r.pack_id], Object.values(r.round_questions ?? {}));
        const awards = computeAwards(r, players, all, getQuestion);
        const snap = buildResultSnapshot(awards, r, new Date(), { packLabel: (id) => packLabel(id), levelLabel: (l) => levelLabel(l) });
        const id = await api.createResult(code, snap);
        if (statusRef.current !== 'ended') return; // 그 사이 한 판 더
        applyRoom(await api.updateRoom(code, { result_id: id }));
      } catch {
        timer = setTimeout(() => setTick((t) => t + 1), 4000);
      } finally {
        working.current = false;
      }
    })();
    return () => { if (timer) clearTimeout(timer); };
  }, [status, resultId, code, tick, applyRoom]);
}

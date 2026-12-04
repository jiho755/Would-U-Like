import { describe, expect, it } from 'vitest';
import { SupabaseApi } from './supabaseApi';
import type { Room } from '../game/types';

/** supabase-js 클라이언트를 가짜로 바꿔 끼워 RPC 오류 처리(옛 DB 대체 경로)만 확인한다 */
function makeApi(rpc: (name: string, args: unknown) => { data?: unknown; error?: { code?: string; message: string } | null }, answers: { player_id: string }[] = []) {
  const api = new SupabaseApi('http://localhost:1', 'key');
  const calls: string[] = [];
  const room = { code: 'ABCD', target_index: 1, q_index: 2, status: 'choosing', host_id: 'h', target_order: [] } as unknown as Room;
  (api as unknown as { sb: unknown }).sb = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }) },
    rpc: async (name: string, args: unknown) => { calls.push(name); return { data: null, error: null, ...rpc(name, args) }; },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (col: string, v: unknown) => { calls.push(`${table}.eq(${col},${String(v)})`); return q; };
      q.maybeSingle = async () => ({ data: room, error: null });
      q.then = (res: (v: unknown) => unknown) => res({ data: answers, error: null });
      return q;
    },
  };
  return { api, calls };
}

describe('SupabaseApi: 서버(0008)에 함수가 없을 때', () => {
  it('roundSubmissions: PGRST202 면 읽을 수 있는 답으로 대신하고, 이후에는 RPC 를 다시 부르지 않는다', async () => {
    const { api, calls } = makeApi(() => ({ error: { code: 'PGRST202', message: 'not found' } }), [{ player_id: 'a' }, { player_id: 'b' }]);
    expect(await api.roundSubmissions('ABCD')).toEqual(['a', 'b']);
    expect(calls).toContain('answers.eq(round_key,1-2)'); // 현재 라운드 기준
    await api.roundSubmissions('ABCD');
    expect(calls.filter((c) => c === 'round_submissions')).toHaveLength(1);
  });

  it('roundSubmissions: 함수가 있으면 그 결과를 그대로', async () => {
    const { api } = makeApi(() => ({ data: ['x', 'y'] }));
    expect(await api.roundSubmissions('ABCD')).toEqual(['x', 'y']);
  });

  it('roundSubmissions: 다른 오류(권한 등)는 대체하지 않고 던진다', async () => {
    const { api } = makeApi(() => ({ error: { code: '42501', message: 'nope' } }));
    await expect(api.roundSubmissions('ABCD')).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('getBoard / takeOverHost / transferHost: 함수가 없으면 unsupported, 열쇠가 틀리면 null', async () => {
    const missing = makeApi(() => ({ error: { code: '42883', message: 'function does not exist' } }));
    await expect(missing.api.getBoard('ABCD', 'k')).rejects.toMatchObject({ code: 'unsupported' });
    await expect(missing.api.takeOverHost('ABCD')).rejects.toMatchObject({ code: 'unsupported' });
    await expect(missing.api.transferHost('ABCD', 'p')).rejects.toMatchObject({ code: 'unsupported' });
    const wrongKey = makeApi(() => ({ data: null }));
    expect(await wrongKey.api.getBoard('ABCD', 'bad')).toBeNull();
  });

  it('getBoard: 응답을 Board 로 바꾼다 (players 에 room_code 를 채운다)', async () => {
    const { api, calls } = makeApi(() => ({ data: {
      room: { code: 'ABCD', status: 'reveal' },
      players: [{ id: 'a', name: '가나', score: 2, joined_at: 't' }],
      submitted: ['a'], answers: [{ room_code: 'ABCD', round_key: '0-0', player_id: 'a', choice: 'A' }],
    } }));
    const b = await api.getBoard('ABCD', 'k');
    expect(b!.players).toEqual([{ room_code: 'ABCD', id: 'a', name: '가나', score: 2 }]);
    expect(b!.submitted).toEqual(['a']);
    expect(b!.answers).toHaveLength(1);
    expect(calls).toContain('get_board');
  });

  it('hostHeartbeat: 함수가 없어도 던지지 않고 다시 부르지 않는다', async () => {
    const { api, calls } = makeApi(() => ({ error: { code: 'PGRST202', message: 'x' } }));
    await expect(api.hostHeartbeat('ABCD')).resolves.toBeUndefined();
    await api.hostHeartbeat('ABCD');
    expect(calls.filter((c) => c === 'host_heartbeat')).toHaveLength(1);
  });

  it('transferHost 오류 코드: 23503(받는 사람이 참여자가 아님) → invalid, 42501 → forbidden', async () => {
    expect(await makeApi(() => ({ error: { code: '23503', message: 'x' } })).api.transferHost('ABCD', 'p').catch((e) => e.code)).toBe('invalid');
    expect(await makeApi(() => ({ error: { code: '42501', message: 'x' } })).api.transferHost('ABCD', 'p').catch((e) => e.code)).toBe('forbidden');
  });
});

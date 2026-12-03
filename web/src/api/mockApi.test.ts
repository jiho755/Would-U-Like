import { beforeEach, describe, expect, it, vi } from 'vitest';

/** 최소한의 Storage 흉내 (node 환경에는 localStorage 가 없다) */
class MemStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

/** 탭마다 sessionStorage 가 따로라 uid 가 다르다: 테스트에서는 getUserId 를 고정해 흉내 낸다 */
async function newApi(uid: string) {
  const { MockApi } = await import('./mockApi');
  const api = new MockApi();
  api.getUserId = async () => uid;
  return api;
}

const local = new MemStorage();
beforeEach(() => {
  local.clear();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', new MemStorage());
});

describe('MockApi.closeRoom', () => {
  it('방/참여자/답을 모두 지운다', async () => {
    const host = await newApi('host');
    const room = await host.createRoom({ pack_id: 'daily', per_target: 3, level: 2 });
    const guest = await newApi('guest');
    await guest.joinRoom(room.code, '가나');
    await host.updateRoom(room.code, { status: 'choosing', target_index: 0, q_index: 0, question_id: 'q' });
    await guest.submitAnswer(room.code, '0-0', 'A');
    const other = await host.createRoom({ pack_id: 'daily', per_target: 3, level: 2 });

    await host.closeRoom(room.code);

    expect(await host.getRoom(room.code)).toBeNull();
    expect(await guest.getRoom(room.code)).toBeNull();
    const left = Array.from({ length: local.length }, (_, i) => local.key(i)!).filter((k) => k.includes(room.code));
    expect(left).toEqual([]);
    expect(await host.getRoom(other.code)).not.toBeNull(); // 다른 방은 그대로
  });

  it('방장이 아니면 forbidden, 방이 없으면 조용히 넘어간다', async () => {
    const host = await newApi('host');
    const room = await host.createRoom({ pack_id: 'daily', per_target: 3, level: 2 });
    const guest = await newApi('guest');
    await expect(guest.closeRoom(room.code)).rejects.toMatchObject({ code: 'forbidden' });
    expect(await host.getRoom(room.code)).not.toBeNull();
    await host.closeRoom(room.code);
    await expect(host.closeRoom(room.code)).resolves.toBeUndefined();
  });

  it('구독 중인 쪽에 closed 신호가 간다', async () => {
    const host = await newApi('host');
    const room = await host.createRoom({ pack_id: 'daily', per_target: 3, level: 2 });
    const events: string[] = [];
    host.subscribe(room.code, (e) => events.push(e.kind));
    await host.closeRoom(room.code);
    expect(events).toContain('any'); // 같은 탭은 DB 변경 알림처럼 any
  });
});

describe('forgetRoom', () => {
  it('저장된 방장 방이 같은 코드일 때만 LAST_HOST_KEY 를 지우고, 질문 기록은 항상 지운다', async () => {
    vi.resetModules();
    vi.stubGlobal('localStorage', local);
    const { forgetRoom, LAST_HOST_KEY, usedKey } = await import('../ConfirmHome');
    local.setItem(LAST_HOST_KEY, 'ABCD');
    local.setItem(usedKey('ABCD'), '["q1"]');
    forgetRoom('WXYZ');
    expect(local.getItem(LAST_HOST_KEY)).toBe('ABCD');
    forgetRoom('ABCD');
    expect(local.getItem(LAST_HOST_KEY)).toBeNull();
    expect(local.getItem(usedKey('ABCD'))).toBeNull();
  });
});

describe('MockApi.createRoom / peekRoom', () => {
  it('createRoom 은 방을 돌려주고 peekRoom 이 바로 같은 행을 준다', async () => {
    const api = await newApi('host-1');
    expect(api.peekRoom('ZZZZ')).toBeUndefined();
    const room = await api.createRoom({ pack_id: 'daily', per_target: 3, level: 2 });
    expect(room.host_id).toBe('host-1');
    expect(room.status).toBe('lobby');
    expect(api.peekRoom(room.code)).toMatchObject({ code: room.code, host_id: 'host-1' });
    expect(await api.getRoom(room.code)).toMatchObject({ code: room.code });
  });

  it('updateRoom 결과가 peekRoom 에 반영되고, closeRoom 하면 사라진다', async () => {
    const api = await newApi('host-1');
    const room = await api.createRoom({ pack_id: 'daily', per_target: 3, level: 2 });
    await api.updateRoom(room.code, { level: 3 });
    expect(api.peekRoom(room.code)?.level).toBe(3);
    await api.closeRoom(room.code);
    expect(api.peekRoom(room.code)).toBeUndefined();
  });

  it('warmUp 은 던지지 않는다', async () => {
    const api = await newApi('host-1');
    await expect(api.warmUp()).resolves.toBeUndefined();
  });
});

describe('MockApi round_questions', () => {
  it('질문 id 와 함께 기록되고, 한 판 더(resetRoom)에서 비워진다', async () => {
    const api = await newApi('host-1');
    const room = await api.createRoom({ pack_id: 'daily', per_target: 2, level: 2 });
    expect(room.round_questions).toEqual({});
    const r1 = await api.updateRoom(room.code, { status: 'choosing', question_id: 'q1', round_questions: { '0-0': 'q1' } });
    expect(r1.round_questions).toEqual({ '0-0': 'q1' });
    const r2 = await api.updateRoom(room.code, { q_index: 1, question_id: 'q2', round_questions: { '0-0': 'q1', '0-1': 'q2' } });
    expect((await api.getRoom(room.code))?.round_questions).toEqual({ '0-0': 'q1', '0-1': 'q2' });
    expect(r2.question_id).toBe('q2');
    const reset = await api.resetRoom(room.code, null);
    expect(reset.round_questions).toEqual({});
  });
});

describe('MockApi results', () => {
  const snap = {
    v: 1 as const, appName: '니픽내픽', createdAt: '2026-12-03T00:00:00.000Z', packId: 'daily', packLabel: '일상', level: 2, levelLabel: '중간맛',
    perTarget: 3, playerCount: 2, winner: { names: ['가나'], score: 2, coWinner: false, noWinner: false },
    ranking: [{ rank: 1, name: '가나', score: 2 }, { rank: 2, name: '다라', score: 0 }], highlights: [],
  };
  it('방장이 저장하면 id 로 누구나(방에 없던 사람도) 읽는다, 없는 id 는 null', async () => {
    const host = await newApi('host-1');
    const room = await host.createRoom({ pack_id: 'daily', per_target: 3, level: 2 });
    const id = await host.createResult(room.code, snap);
    expect(id).toMatch(/^[a-z0-9]{10}$/);
    const stranger = await newApi('stranger');
    expect(await stranger.getResult(id)).toEqual(snap);
    expect(await stranger.getResult('zzzzzzzzzz')).toBeNull();
  });
  it('방장이 아니면 저장할 수 없다', async () => {
    const host = await newApi('host-1');
    const room = await host.createRoom({ pack_id: 'daily', per_target: 3, level: 2 });
    const other = await newApi('other');
    await expect(other.createResult(room.code, snap)).rejects.toMatchObject({ code: 'forbidden' });
  });
  it('result_id 를 방에 적고, 한 판 더(resetRoom)에서 비워진다. 방을 닫아도 결과는 남는다', async () => {
    const host = await newApi('host-1');
    const room = await host.createRoom({ pack_id: 'daily', per_target: 3, level: 2 });
    const id = await host.createResult(room.code, snap);
    expect((await host.updateRoom(room.code, { status: 'ended', result_id: id })).result_id).toBe(id);
    expect((await host.resetRoom(room.code, null)).result_id).toBeNull();
    await host.closeRoom(room.code);
    expect(await host.getResult(id)).toEqual(snap);
  });
});

describe('MockApi.joinRoom 닉네임 중복', () => {
  const setup = async () => {
    const host = await newApi('host');
    const room = await host.createRoom({ pack_id: 'daily', per_target: 3, level: 2 });
    const a = await newApi('a');
    await a.joinRoom(room.code, 'JiHo');
    return { room, a };
  };
  const dup = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({ code: 'duplicate' });

  it('같은 이름/공백/대소문자 차이는 거절', async () => {
    const { room } = await setup();
    const b = await newApi('b');
    await dup(b.joinRoom(room.code, 'JiHo'));
    await dup(b.joinRoom(room.code, '  jiho '));
    await dup(b.joinRoom(room.code, 'JIHO'));
    const c = await newApi('c');
    await c.joinRoom(room.code, 'Jo  Ann');
    await dup(b.joinRoom(room.code, ' jo ann'));
    expect((await b.joinRoom(room.code, '다른이름')).name).toBe('다른이름');
  });

  it('같은 uid 는 자기 이름을 다시 쓰거나 대소문자만 바꿔도 된다', async () => {
    const { room, a } = await setup();
    expect((await a.joinRoom(room.code, 'JiHo')).name).toBe('JiHo');
    expect((await a.joinRoom(room.code, ' jiho ')).name).toBe('jiho');
  });

  it('남의 이름으로 바꾸기는 거절, 다른 방이면 허용', async () => {
    const { room, a } = await setup();
    const b = await newApi('b');
    await b.joinRoom(room.code, '나');
    await dup(b.joinRoom(room.code, 'jiho'));
    expect((await a.listPlayers(room.code)).find((p) => p.id === 'b')?.name).toBe('나');
    const host = await newApi('host2');
    const other = await host.createRoom({ pack_id: 'daily', per_target: 3, level: 2 });
    expect((await b.joinRoom(other.code, 'JiHo')).name).toBe('JiHo');
  });
});

describe('MockApi.revealRound', () => {
  const setup = async () => {
    const host = await newApi('host');
    const room = await host.createRoom({ pack_id: 'daily', per_target: 2, level: 2 });
    const g1 = await newApi('g1');
    const g2 = await newApi('g2');
    await g1.joinRoom(room.code, '가나');
    await g2.joinRoom(room.code, '다라');
    await host.updateRoom(room.code, { status: 'choosing', target_order: ['g1', 'g2'], target_index: 0, q_index: 0, question_id: 'q' });
    return { host, g1, g2, code: room.code };
  };

  it('점수를 저장하고 방을 reveal 로 바꿔 갱신된 행을 돌려준다', async () => {
    const { host, g1, g2, code } = await setup();
    await g1.submitAnswer(code, '0-0', 'A');
    await g2.submitAnswer(code, '0-0', 'A');
    const room = await host.revealRound(code, '0-0');
    expect(room.status).toBe('reveal');
    const players = await host.listPlayers(code);
    expect(Object.fromEntries(players.map((p) => [p.id, p.score]))).toEqual({ g1: 0, g2: 1 });
    expect((await host.getRoom(code))?.status).toBe('reveal');
  });

  it('방장이 아니거나, choosing 이 아니거나, round_key 가 다르거나, 대상자가 안 냈으면 거부', async () => {
    const { host, g1, g2, code } = await setup();
    await g2.submitAnswer(code, '0-0', 'A');
    await expect(g1.revealRound(code, '0-0')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(host.revealRound(code, '0-1')).rejects.toMatchObject({ code: 'conflict' });
    await expect(host.revealRound(code, '0-0')).rejects.toMatchObject({ code: 'invalid' }); // 대상자 g1 이 아직
    await g1.submitAnswer(code, '0-0', 'B');
    await host.revealRound(code, '0-0');
    await expect(host.revealRound(code, '0-0')).rejects.toMatchObject({ code: 'conflict' }); // 이미 공개됨
  });
});

describe('mockLagMs', () => {
  it('?lag= 를 ms 로 읽는다 (없거나 잘못되면 0, 최대 5000)', async () => {
    const { mockLagMs } = await import('./mockApi');
    expect(mockLagMs('?mock=1&lag=150')).toBe(150);
    expect(mockLagMs('?mock=1')).toBe(0);
    expect(mockLagMs('?lag=abc')).toBe(0);
    expect(mockLagMs('?lag=-5')).toBe(0);
    expect(mockLagMs('?lag=99999')).toBe(5000);
  });
});

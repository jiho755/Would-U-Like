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

/** 방장(host)도 참여자로 같이 플레이하는 방: host + g1 + g2, 첫 대상자 g1, choosing */
async function playingRoom() {
  const host = await newApi('host');
  const room = await host.createRoom({ pack_id: 'daily', per_target: 2, level: 2 });
  const g1 = await newApi('g1');
  const g2 = await newApi('g2');
  await host.joinRoom(room.code, '방장');
  await g1.joinRoom(room.code, '가나');
  await g2.joinRoom(room.code, '다라');
  await host.updateRoom(room.code, { status: 'choosing', target_order: ['g1', 'host', 'g2'], target_index: 0, q_index: 0, question_id: 'q' });
  return { host, g1, g2, code: room.code, display_key: room.display_key! };
}

describe('폰 우선 모델: 답 읽기 규칙 (answers_select 0008)', () => {
  it('공개 전에는 방장도 내 답만 읽는다 (listAnswers / listAllAnswers)', async () => {
    const { host, g1, g2, code } = await playingRoom();
    await g1.submitAnswer(code, '0-0', 'A');
    await g2.submitAnswer(code, '0-0', 'B');
    await host.submitAnswer(code, '0-0', 'A');
    for (const list of [await host.listAnswers(code, '0-0'), await host.listAllAnswers(code)]) {
      expect(list.map((a) => a.player_id)).toEqual(['host']);
    }
    expect((await g1.listAnswers(code, '0-0')).map((a) => a.player_id)).toEqual(['g1']);
    expect((await g2.listAllAnswers(code)).map((a) => a.player_id)).toEqual(['g2']);
  });

  it('공개 뒤(reveal/talk/ended)에는 방 멤버(방장 포함)가 전부 읽고, 멤버가 아닌 사람은 내 답뿐', async () => {
    const { host, g1, g2, code } = await playingRoom();
    await g1.submitAnswer(code, '0-0', 'A');
    await g2.submitAnswer(code, '0-0', 'B');
    await host.revealRound(code, '0-0');
    const ids = (l: { player_id: string }[]) => l.map((a) => a.player_id).sort();
    expect(ids(await host.listAnswers(code, '0-0'))).toEqual(['g1', 'g2']);
    expect(ids(await g2.listAnswers(code, '0-0'))).toEqual(['g1', 'g2']);
    expect(ids(await g1.listAllAnswers(code))).toEqual(['g1', 'g2']);
    await host.updateRoom(code, { status: 'talk' });
    expect(ids(await g1.listAnswers(code, '0-0'))).toEqual(['g1', 'g2']);
    await host.updateRoom(code, { status: 'ended' });
    expect(ids(await g1.listAnswers(code, '0-0'))).toEqual(['g1', 'g2']);
    const stranger = await newApi('stranger');
    expect(await stranger.listAnswers(code, '0-0')).toEqual([]);
    expect(await stranger.listAllAnswers(code)).toEqual([]);
  });
});

describe('MockApi.roundSubmissions (round_submissions RPC)', () => {
  it('현재 라운드에 낸 참여자 id 만 (선택지 없이), 멤버/방장만', async () => {
    const { host, g1, g2, code } = await playingRoom();
    expect(await host.roundSubmissions(code)).toEqual([]);
    await g1.submitAnswer(code, '0-0', 'A');
    await host.submitAnswer(code, '0-0', 'B');
    expect((await g2.roundSubmissions(code)).sort()).toEqual(['g1', 'host']);
    expect((await host.roundSubmissions(code)).sort()).toEqual(['g1', 'host']);
    const stranger = await newApi('stranger');
    await expect(stranger.roundSubmissions(code)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(g1.roundSubmissions('ZZZZ')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('라운드가 바뀌면 새 라운드 기준, 나간 참여자의 답은 빼고 센다', async () => {
    const { host, g1, g2, code } = await playingRoom();
    await g1.submitAnswer(code, '0-0', 'A');
    await g2.submitAnswer(code, '0-0', 'A');
    await host.updateRoom(code, { q_index: 1 });
    expect(await host.roundSubmissions(code)).toEqual([]);
    await host.updateRoom(code, { q_index: 0 });
    expect((await host.roundSubmissions(code)).sort()).toEqual(['g1', 'g2']);
    await host.removePlayer(code, 'g2');
    expect(await host.roundSubmissions(code)).toEqual(['g1']);
  });
});

describe('MockApi.getBoard (get_board RPC)', () => {
  it('열쇠가 틀리거나 없는 방이면 null, 맞으면 로그인·참여 없이 읽는다 (display_key 는 빼고)', async () => {
    const { g1, code, display_key } = await playingRoom();
    const tv = await newApi('tv-viewer'); // 방 멤버가 아니다
    expect(await tv.getBoard(code, 'nope')).toBeNull();
    expect(await tv.getBoard(code, '')).toBeNull();
    expect(await tv.getBoard('ZZZZ', display_key)).toBeNull();
    await g1.submitAnswer(code, '0-0', 'A');
    const b = await tv.getBoard(code, display_key);
    expect(b).not.toBeNull();
    expect(b!.room.code).toBe(code);
    expect((b!.room as { display_key?: string }).display_key).toBeUndefined();
    expect(b!.players.map((p) => p.name).sort()).toEqual(['가나', '다라', '방장']);
    expect(b!.submitted).toEqual(['g1']);
    expect(b!.answers).toEqual([]); // 공개 전에는 선택지를 담지 않는다
  });

  it('공개 이후에만 모든 답을 담는다', async () => {
    const { host, g1, g2, code, display_key } = await playingRoom();
    await g1.submitAnswer(code, '0-0', 'A');
    await g2.submitAnswer(code, '0-0', 'B');
    await host.revealRound(code, '0-0');
    const tv = await newApi('tv-viewer');
    const b = await tv.getBoard(code, display_key);
    expect(b!.room.status).toBe('reveal');
    expect(b!.answers.map((a) => `${a.player_id}:${a.choice}`).sort()).toEqual(['g1:A', 'g2:B']);
    await host.updateRoom(code, { status: 'ended' });
    expect((await tv.getBoard(code, display_key))!.answers).toHaveLength(2);
  });

  it('방마다 열쇠가 다르다', async () => {
    const host = await newApi('host');
    const a = await host.createRoom({ pack_id: 'daily', per_target: 1, level: 1 });
    const b = await host.createRoom({ pack_id: 'daily', per_target: 1, level: 1 });
    expect(a.display_key).toMatch(/^[0-9a-f]{12,}$/);
    expect(a.display_key).not.toBe(b.display_key);
    expect(await host.getBoard(a.code, b.display_key!)).toBeNull();
  });
});

describe('방장 넘기기: heartbeat / take_over_host / transfer_host', () => {
  it('heartbeat 는 방장만 host_seen_at 을 갱신한다', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-04T10:00:00Z'));
      const { host, g1, code } = await playingRoom();
      vi.setSystemTime(new Date('2026-12-04T10:00:20Z'));
      await g1.hostHeartbeat(code);
      expect((await host.getRoom(code))!.host_seen_at).toBe('2026-12-04T10:00:00.000Z');
      await host.hostHeartbeat(code);
      expect((await g1.getRoom(code))!.host_seen_at).toBe('2026-12-04T10:00:20.000Z');
    } finally { vi.useRealTimers(); }
  });

  it('방장이 45초 안에 보였으면 맡을 수 없고(conflict), 45초가 지나면 참여자가 맡는다. 멤버가 아니면 거절', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-04T10:00:00Z'));
      const { host, g1, g2, code } = await playingRoom();
      const stranger = await newApi('stranger');
      vi.setSystemTime(new Date('2026-12-04T10:00:30Z'));
      await expect(g1.takeOverHost(code)).rejects.toMatchObject({ code: 'conflict' });
      vi.setSystemTime(new Date('2026-12-04T10:00:44Z'));
      await expect(g1.takeOverHost(code)).rejects.toMatchObject({ code: 'conflict' });
      await host.hostHeartbeat(code); // 방장이 신호를 보내면 다시 처음부터
      vi.setSystemTime(new Date('2026-12-04T10:01:20Z'));
      await expect(g1.takeOverHost(code)).rejects.toMatchObject({ code: 'conflict' });
      vi.setSystemTime(new Date('2026-12-04T10:01:46Z'));
      await expect(stranger.takeOverHost(code)).rejects.toMatchObject({ code: 'forbidden' });
      const r = await g1.takeOverHost(code);
      expect(r.host_id).toBe('g1');
      expect((await g2.getRoom(code))!.host_id).toBe('g1');
      // 새 방장은 방을 바꿀 수 있고, 옛 방장은 못 바꾼다 (rooms_update / reveal_round 가 현재 방장을 본다)
      await g1.updateRoom(code, { per_target: 3 });
      await expect(host.updateRoom(code, { per_target: 4 })).rejects.toMatchObject({ code: 'forbidden' });
      await expect(host.revealRound(code, '0-0')).rejects.toMatchObject({ code: 'forbidden' });
      await expect(host.takeOverHost(code)).rejects.toMatchObject({ code: 'conflict' }); // 방금 g1 이 신호를 새로 적었다
      // 이미 방장이면 그대로
      expect((await g1.takeOverHost(code)).host_id).toBe('g1');
    } finally { vi.useRealTimers(); }
  });

  it('transfer_host: 현재 방장만, 받는 사람은 참여자여야 한다. 넘긴 뒤 옛 방장은 권한이 없다', async () => {
    const { host, g1, g2, code } = await playingRoom();
    await expect(g1.transferHost(code, 'g2')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(host.transferHost(code, 'nobody')).rejects.toMatchObject({ code: 'invalid' });
    const r = await host.transferHost(code, 'g2');
    expect(r.host_id).toBe('g2');
    expect((await g1.getRoom(code))!.host_id).toBe('g2');
    await expect(host.transferHost(code, 'g1')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(host.updateRoom(code, { level: 3 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(host.closeRoom(code)).rejects.toMatchObject({ code: 'forbidden' });
    await g2.updateRoom(code, { level: 3 });
    // 새 방장도 공개할 수 있다 (대상자 g1 의 답이 있으면)
    await g1.submitAnswer(code, '0-0', 'A');
    expect((await g2.revealRound(code, '0-0')).status).toBe('reveal');
  });

  it('새 방장은 점수 저장·결과 저장·참여자 내보내기도 할 수 있다', async () => {
    const { host, g1, g2, code } = await playingRoom();
    await host.transferHost(code, 'g1');
    await g1.setScores(code, { g2: 3 });
    expect((await g1.listPlayers(code)).find((p) => p.id === 'g2')!.score).toBe(3);
    await expect(host.setScores(code, { g2: 9 })).rejects.toMatchObject({ code: 'forbidden' });
    await g1.removePlayer(code, 'g2');
    expect((await g1.listPlayers(code)).map((p) => p.id).sort()).toEqual(['g1', 'host']);
    void g2;
  });
});

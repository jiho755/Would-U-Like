import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { generateRoomCode, cleanName, planReset, totalScores, duplicateNameMessage } from '../game/logic';
import { t } from '../i18n';
import { generateResultId, parseSnapshot, type ResultSnapshot } from '../game/resultSnapshot';
import type { Answer, Board, Choice, PackContext, Player, RemoteQ, Room, RoomPatch, VerifyResult } from '../game/types';
import { ApiError, type CreateRoomInput, type GameApi, type RoomEvent } from './GameApi';

/**
 * 실서비스용. supabase/migrations/0001_init.sql … 0008_phone_first.sql 의 테이블/컬럼/RLS/RPC와 맞춰 쓴다.
 * - 익명 로그인(세션이 있으면 재사용)으로 auth.uid() 확보
 * - rooms/players/answers: postgres_changes 구독 (RLS를 따르므로 공개 전 남의 답 변경은 안 온다)
 * - 방 단위 공용 채널 `game:{CODE}` (Realtime Broadcast, self:false)로 "바뀌었어요" 신호를 즉시 보낸다.
 *   postgres_changes 는 보조 경로(놓친 신호 보충)로 남기고, 같은 변경은 한 번만 읽도록 겹치는 신호를 거른다.
 * - service_role 키는 쓰지 않는다 (publishable 키만)
 *
 * 주의: players insert 뒤에는 .select()로 되읽지 않는다. players_select 정책이 같은 문장 안에서
 * 방금 넣은 행을 못 볼 수 있어서, insert와 select를 따로 한다. (rooms 는 누구나 읽을 수 있어 insert+select 한 번에 한다)
 */
type PgError = { code?: string; message: string; details?: string } | null;

function mapError(e: NonNullable<PgError>): ApiError {
  // 0009: 잠긴 유료 팩 (get_pack / rooms_pack_guard 가 'pack_locked' 로 거절)
  if (e.message.includes('pack_locked')) return new ApiError('pack_locked', t('err.packLocked'));
  switch (e.code) {
    case '23505': return new ApiError('conflict', e.message);
    case '23514': return new ApiError('invalid', e.message);
    case '42501': return new ApiError('forbidden', e.message); // RLS 위반
    case '55000': return new ApiError('conflict', e.message); // reveal_round: 상태/라운드가 안 맞음
    case 'P0002': return new ApiError('not_found', e.message); // reveal_round: 방이 없음
    case '23503': return new ApiError('invalid', e.message); // transfer_host: 받는 사람이 참여자가 아님
    case 'PGRST116': return new ApiError('not_found', e.message);
    default: return new ApiError('network', e.message);
  }
}

/** players 쓰기 오류: 닉네임 유니크 인덱스 위반이면 duplicate (기본키 충돌 등 다른 23505는 기존 매핑) */
function mapPlayerWriteError(e: NonNullable<PgError>): ApiError {
  if (e.code === '23505' && isNameUniqueViolation(e)) {
    return new ApiError('duplicate', duplicateNameMessage());
  }
  return mapError(e);
}

const isNameUniqueViolation = (e: NonNullable<PgError>) => `${e.message} ${e.details ?? ''}`.includes('players_room_name_unique');
const isPrimaryKeyViolation = (e: NonNullable<PgError>) => `${e.message} ${e.details ?? ''}`.includes('players_pkey');
/** reveal_round 함수가 서버에 없다 (마이그레이션 0007 전): PostgREST 스키마 캐시 PGRST202 / Postgres 42883 */
const isMissingFunction = (e: NonNullable<PgError>) => e.code === 'PGRST202' || e.code === '42883';
const needs0008 = () => t('err.needs0008');

export class SupabaseApi implements GameApi {
  readonly kind = 'supabase' as const;
  private sb: SupabaseClient;
  private uidPromise: Promise<string> | null = null;
  /** 마지막으로 알고 있는 방 행 (peekRoom 용) */
  private roomCache = new Map<string, Room>();
  private roomCacheAt = new Map<string, number>();
  /** reveal_round RPC 가 없다고 한 번 확인되면 이 세션에서는 다시 묻지 않는다 */
  private revealRpcMissing = false;
  /** 0008 의 RPC 가 없다고 확인된 것들 (이 세션에서는 다시 묻지 않는다) */
  private missing = new Set<'round_submissions' | 'host_heartbeat'>();

  private cacheRoom(room: Room) {
    this.roomCache.set(room.code, room);
    this.roomCacheAt.set(room.code, Date.now());
  }
  private uncacheRoom(code: string) {
    this.roomCache.delete(code);
    this.roomCacheAt.delete(code);
  }

  constructor(url: string, key: string) {
    this.sb = createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'wul-auth' },
    });
  }

  getUserId(): Promise<string> {
    if (!this.uidPromise) {
      this.uidPromise = (async () => {
        const { data: s } = await this.sb.auth.getSession();
        if (s.session) return s.session.user.id;
        const { data, error } = await this.sb.auth.signInAnonymously();
        if (error || !data.user) throw new ApiError('network', error?.message ?? t('err.anonLogin'));
        return data.user.id;
      })().catch((e) => {
        this.uidPromise = null; // 다음에 다시 시도
        throw e;
      });
    }
    return this.uidPromise;
  }

  peekRoom(code: string, maxAgeMs?: number): Room | undefined {
    const r = this.roomCache.get(code);
    if (!r) return undefined;
    if (maxAgeMs !== undefined && Date.now() - (this.roomCacheAt.get(code) ?? 0) > maxAgeMs) return undefined;
    return r;
  }

  /** 홈에서 미리 호출: 토큰 갱신 → DB 연결 데우기 → 실시간 소켓 미리 연결. 절대 던지지 않는다. */
  async warmUp(): Promise<void> {
    try {
      await this.getUserId(); // 만료된 세션이면 여기서 토큰을 미리 갱신한다
    } catch { return; }
    try {
      await this.sb.from('rooms').select('code').limit(1); // 에러는 무시: 연결만 데우면 된다
    } catch { /* 무시 */ }
    try {
      // 이미 연결 중/연결됨이면 아무 일도 안 한다. 채널 구독(subscribe)도 내부에서 같은 소켓의 connect() 를 부르므로 소켓은 하나다.
      this.sb.realtime.connect();
    } catch { /* 무시 */ }
  }

  async createRoom(input: CreateRoomInput): Promise<Room> {
    const uid = await this.getUserId();
    for (let i = 0; i < 8; i++) {
      const code = generateRoomCode();
      // 한 번의 왕복으로 넣고 행을 돌려받는다 (rooms_select 는 로그인한 누구나 읽을 수 있다)
      const { data, error } = await this.sb.from('rooms').insert({
        code,
        host_id: uid,
        pack_id: input.pack_id,
        per_target: input.per_target,
        level: input.level,
      }).select().single();
      if (!error) {
        const room = data as Room;
        this.cacheRoom(room);
        return room;
      }
      if (error.code !== '23505') throw mapError(error); // 코드 충돌이면 다시 뽑는다
    }
    throw new ApiError('conflict', t('err.codeFailed'));
  }

  async getRoom(code: string): Promise<Room | null> {
    await this.getUserId(); // 로그인 전이면 anon 역할이라 테이블 권한이 없다
    const { data, error } = await this.sb.from('rooms').select('*').eq('code', code).maybeSingle();
    if (error) throw mapError(error);
    const room = (data as Room | null) ?? null;
    if (room) this.cacheRoom(room); else this.uncacheRoom(code);
    return room;
  }

  async updateRoom(code: string, patch: RoomPatch): Promise<Room> {
    await this.getUserId(); // 로그인 전이면 anon 역할이라 테이블 권한이 없다
    // rooms_update: host_id = auth.uid() 인 행만. 0행이면 RLS에 걸린 것.
    let { data, error } = await this.sb.from('rooms').update(patch).eq('code', code).select();
    // 마이그레이션 0004 전의 DB: round_questions 컬럼이 없으면 그 값만 빼고 다시 (명장면만 사라지고 게임은 진행된다)
    if (error && 'round_questions' in patch && /round_questions/.test(error.message)) {
      const { round_questions: _drop, ...rest } = patch;
      void _drop;
      ({ data, error } = await this.sb.from('rooms').update(rest).eq('code', code).select());
    }
    // 마이그레이션 0005 전의 DB: result_id 컬럼이 없으면 그 값만 빼고 다시 (결과 링크만 못 만들고 게임은 진행된다)
    if (error && 'result_id' in patch && /result_id/.test(error.message)) {
      const { result_id: _drop, ...rest } = patch;
      void _drop;
      ({ data, error } = await this.sb.from('rooms').update(rest).eq('code', code).select());
    }
    if (error) throw mapError(error);
    if (!data || data.length === 0) throw new ApiError('forbidden', t('err.hostOnlyUpdate'));
    const room = data[0] as Room;
    this.cacheRoom(room);
    this.sendGame(code, 'room', room);
    return room;
  }

  async revealRound(code: string, expectedRoundKey: string): Promise<Room> {
    await this.getUserId();
    if (!this.revealRpcMissing) {
      // 서버 한 번: 방장/상태/라운드 확인 + 총점 계산·저장 + status 'reveal' (0007_reveal_rpc.sql)
      const { data, error } = await this.sb.rpc('reveal_round', { p_code: code, p_expected_round_key: expectedRoundKey });
      if (!error) {
        const room = (Array.isArray(data) ? data[0] : data) as Room | null | undefined;
        if (!room) throw new ApiError('network', t('err.emptyReveal'));
        this.cacheRoom(room);
        this.sendGame(code, 'room', room);
        return room;
      }
      if (!isMissingFunction(error)) throw mapError(error);
      this.revealRpcMissing = true; // 함수가 아직 없다 → 예전 3단계로
    }
    // 대체 경로 (마이그레이션 0007 전): 읽기 → 점수 → 방 갱신, 왕복 3번. 규칙은 RPC 와 같다.
    const [room, players, all] = await Promise.all([this.getRoom(code), this.listPlayers(code), this.listAllAnswers(code)]);
    if (!room) throw new ApiError('not_found', t('err.roomNotFound'));
    const key = `${room.target_index}-${room.q_index}`;
    if (room.status !== 'choosing' || key !== expectedRoundKey) {
      throw new ApiError('conflict', t('err.cannotReveal'));
    }
    const targetId = room.target_order[room.target_index];
    if (!all.some((a) => a.round_key === key && a.player_id === targetId)) throw new ApiError('invalid', t('err.targetNotSubmitted'));
    await this.setScores(code, totalScores(room.target_order, players.map((p) => p.id), all, key)); // 점수 먼저
    return this.updateRoom(code, { status: 'reveal' });
  }

  async roundSubmissions(code: string): Promise<string[]> {
    await this.getUserId();
    if (!this.missing.has('round_submissions')) {
      const { data, error } = await this.sb.rpc('round_submissions', { p_code: code });
      if (!error) return ((data ?? []) as string[]);
      if (!isMissingFunction(error)) throw mapError(error);
      this.missing.add('round_submissions');
    }
    // 대체 경로 (마이그레이션 0008 전, 0008 적용 뒤 제거): 읽을 수 있는 답에서 센다.
    // 옛 규칙에서는 방장만 남의 답을 읽으므로 방장 화면에서만 정확하다 (참여자는 내 답뿐).
    const room = this.roomCache.get(code) ?? (await this.getRoom(code));
    if (!room) throw new ApiError('not_found', t('err.roomNotFound'));
    const list = await this.listAnswers(code, `${room.target_index}-${room.q_index}`);
    return list.map((a) => a.player_id);
  }

  async getBoard(code: string, key: string): Promise<Board | null> {
    // 로그인 없이 호출한다 (anon 에 열려 있다). 열쇠가 틀리거나 방이 없으면 null.
    const { data, error } = await this.sb.rpc('get_board', { p_code: code, p_key: key });
    if (error) {
      if (isMissingFunction(error)) throw new ApiError('unsupported', needs0008());
      throw mapError(error);
    }
    if (!data) return null;
    const b = data as { room?: Room; players?: Omit<Player, 'room_code'>[]; submitted?: string[]; answers?: Answer[] };
    if (!b.room) return null;
    return {
      room: b.room,
      players: (b.players ?? []).map((p) => ({ room_code: code, id: p.id, name: p.name, score: p.score })),
      submitted: b.submitted ?? [],
      answers: b.answers ?? [],
    };
  }

  async myPacks(): Promise<string[]> {
    await this.getUserId();
    const { data, error } = await this.sb.rpc('my_packs');
    if (error) {
      if (isMissingFunction(error)) return []; // 0009 전
      throw mapError(error);
    }
    return Array.isArray(data) ? (data as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  }

  async getPack(pack: string, ctx?: PackContext): Promise<RemoteQ[]> {
    // TV 는 로그인 없이 부른다 (anon 에 열려 있다): 여기서는 로그인을 강제하지 않는다
    const { data, error } = await this.sb.rpc('get_pack', { p_pack: pack, p_code: ctx?.code ?? null, p_key: ctx?.key ?? null });
    if (error) {
      if (isMissingFunction(error)) throw new ApiError('pack_locked', t('err.packLocked')); // 0009 전: 유료 팩은 없다
      throw mapError(error);
    }
    return Array.isArray(data) ? (data as RemoteQ[]) : [];
  }

  async verifyPurchase(productId: string, purchaseToken: string): Promise<VerifyResult> {
    await this.getUserId(); // 익명 로그인 세션의 JWT 로 호출된다
    const { data, error } = await this.sb.functions.invoke('verify-purchase', { body: { productId, purchaseToken } });
    if (error) {
      let code = '';
      const ctx = (error as { context?: unknown }).context;
      if (ctx && typeof (ctx as Response).json === 'function') {
        try { code = String(((await (ctx as Response).json()) as { error?: unknown }).error ?? ''); } catch { /* 본문 없음 */ }
      }
      if (code === 'not_configured') throw new ApiError('not_configured', t('pack.notConfigured'));
      if (code === 'not_purchased') throw new ApiError('not_purchased', t('pack.notPurchased'));
      if (!ctx) throw new ApiError('network', error.message); // 서버에 닿지 못함
      throw new ApiError('verify_failed', t('pack.payError'));
    }
    const r = data as { status?: string; packs?: unknown } | null;
    if (r?.status === 'ok') return { status: 'ok', packs: Array.isArray(r.packs) ? (r.packs as unknown[]).filter((x): x is string => typeof x === 'string') : [] };
    if (r?.status === 'pending') return { status: 'pending' };
    throw new ApiError('verify_failed', t('pack.payError'));
  }

  subscribeSignals(code: string, onSignal: () => void, onStatus?: (connected: boolean) => void): () => void {
    const game = this.acquireGame(code, false); // 로그인 없이 공개 채널만
    let cancelled = false;
    const listener = () => { if (!cancelled) onSignal(); };
    const statusListener = (ok: boolean) => { if (!cancelled) onStatus?.(ok); };
    game.listeners.add(listener);
    game.statusListeners.add(statusListener);
    onStatus?.(game.subscribed);
    return () => {
      cancelled = true;
      game.listeners.delete(listener);
      game.statusListeners.delete(statusListener);
      this.releaseGame(code, game);
    };
  }

  async hostHeartbeat(code: string): Promise<void> {
    if (this.missing.has('host_heartbeat')) return;
    try {
      await this.getUserId();
      const { error } = await this.sb.rpc('host_heartbeat', { p_code: code });
      if (error && isMissingFunction(error)) this.missing.add('host_heartbeat');
    } catch { /* 신호 실패는 무시: 다음 주기에 다시 보낸다 */ }
  }

  async takeOverHost(code: string): Promise<Room> {
    await this.getUserId();
    const { data, error } = await this.sb.rpc('take_over_host', { p_code: code });
    if (error) throw isMissingFunction(error) ? new ApiError('unsupported', needs0008()) : mapError(error);
    const room = (Array.isArray(data) ? data[0] : data) as Room | null | undefined;
    if (!room) throw new ApiError('network', t('err.emptyResponse'));
    this.cacheRoom(room);
    this.sendGame(code, 'room', room);
    return room;
  }

  async transferHost(code: string, playerId: string): Promise<Room> {
    await this.getUserId();
    const { data, error } = await this.sb.rpc('transfer_host', { p_code: code, p_player: playerId });
    if (error) throw isMissingFunction(error) ? new ApiError('unsupported', needs0008()) : mapError(error);
    const room = (Array.isArray(data) ? data[0] : data) as Room | null | undefined;
    if (!room) throw new ApiError('network', t('err.emptyResponse'));
    this.cacheRoom(room);
    this.sendGame(code, 'room', room);
    return room;
  }

  async listPlayers(code: string): Promise<Player[]> {
    await this.getUserId(); // 로그인 전이면 anon 역할이라 테이블 권한이 없다
    const { data, error } = await this.sb
      .from('players')
      .select('room_code,id,name,score')
      .eq('room_code', code)
      .order('joined_at', { ascending: true });
    if (error) throw mapError(error);
    return (data ?? []) as Player[];
  }

  async joinRoom(code: string, rawName: string): Promise<Player> {
    const name = cleanName(rawName);
    if (!name) throw new ApiError('invalid', t('join.nameInvalid'));
    const uid = await this.getUserId();
    // 먼저 넣어 본다 (왕복 1번). 방이 없으면 FK(23503), lobby 가 아니면 RLS(42501), 같은 닉네임이면 유니크 인덱스가 막는다.
    // 닉네임 중복은 이 방 사람이 아니면 목록이 안 보여서 미리 확인할 수도 없으니, 인덱스가 최종 판정이다.
    // players_insert: id = auth.uid() 이고 방이 lobby일 때만
    const { error } = await this.sb.from('players').insert({ room_code: code, id: uid, name });
    if (!error) {
      this.sendGame(code, 'players', {});
      return { room_code: code, id: uid, name, score: 0 };
    }
    if (error.code === '23503') throw new ApiError('not_found', t('err.roomNotFound'));
    if (error.code === '23505' && isNameUniqueViolation(error)) throw new ApiError('duplicate', duplicateNameMessage());
    // 이미 입장한 사람(기본키 충돌)이거나, 방이 시작됐는데 내 행이 있는 경우(RLS): 이름 바꾸기로
    if ((error.code === '23505' && isPrimaryKeyViolation(error)) || error.code === '42501') {
      // players_update_self: 이름 바꾸기. 내 행이 없으면 0행 → 시작된 방
      const { data, error: e2 } = await this.sb
        .from('players').update({ name }).eq('room_code', code).eq('id', uid).select('room_code,id,name,score');
      if (e2) throw mapPlayerWriteError(e2);
      if (!data || data.length === 0) throw new ApiError('forbidden', t('err.alreadyStarted'));
      this.sendGame(code, 'players', {});
      return data[0] as Player;
    }
    throw mapPlayerWriteError(error);
  }

  async setScores(code: string, scores: Record<string, number>): Promise<void> {
    await this.getUserId(); // 로그인 전이면 anon 역할이라 테이블 권한이 없다
    // players_update_host
    const results = await Promise.all(
      Object.entries(scores).map(([id, score]) =>
        this.sb.from('players').update({ score }).eq('room_code', code).eq('id', id),
      ),
    );
    const failed = results.find((r) => r.error);
    if (failed?.error) throw mapError(failed.error);
  }

  async submitAnswer(code: string, roundKey: string, choice: Choice): Promise<void> {
    const uid = await this.getUserId();
    // answers_insert: player_id = auth.uid() + 참여자 + status = 'choosing' + round_key = 현재 라운드
    const { error } = await this.sb
      .from('answers')
      .insert({ room_code: code, round_key: roundKey, player_id: uid, choice });
    if (error) throw mapError(error);
    this.sendGame(code, 'answer', { player_id: uid });
  }

  async listAnswers(code: string, roundKey: string): Promise<Answer[]> {
    await this.getUserId(); // 로그인 전이면 anon 역할이라 테이블 권한이 없다
    const { data, error } = await this.sb
      .from('answers')
      .select('room_code,round_key,player_id,choice')
      .eq('room_code', code)
      .eq('round_key', roundKey);
    if (error) throw mapError(error);
    return (data ?? []) as Answer[];
  }

  async listAllAnswers(code: string): Promise<Answer[]> {
    await this.getUserId(); // 로그인 전이면 anon 역할이라 테이블 권한이 없다
    const { data, error } = await this.sb
      .from('answers')
      .select('room_code,round_key,player_id,choice')
      .eq('room_code', code);
    if (error) throw mapError(error);
    return (data ?? []) as Answer[];
  }

  async createResult(roomCode: string, payload: ResultSnapshot): Promise<string> {
    await this.getUserId();
    // results_insert_host: host_id = auth.uid() (기본값) + 내 방. select 정책이 없어서 되읽지 않는다.
    for (let i = 0; i < 6; i++) {
      const id = generateResultId();
      const { error } = await this.sb.from('results').insert({ id, room_code: roomCode, payload });
      if (!error) return id;
      if (error.code !== '23505') throw mapError(error); // id 충돌이면 다시 뽑는다
    }
    throw new ApiError('conflict', t('err.resultIdFailed'));
  }

  async getResult(id: string): Promise<ResultSnapshot | null> {
    // 로그인 없이 호출한다: get_result 는 anon 에도 열려 있어서, 링크만 연 사람에게 익명 계정을 만들지 않는다.
    const { data, error } = await this.sb.rpc('get_result', { p_id: id });
    if (error) throw mapError(error);
    if (!data) return null;
    return parseSnapshot((data as { payload?: unknown }).payload);
  }

  async removePlayer(code: string, playerId: string): Promise<void> {
    await this.getUserId(); // 로그인 전이면 anon 역할이라 테이블 권한이 없다
    // players_delete: id = auth.uid() (나가기) 또는 방장 (내보내기). 권한이 없으면 0행이라 조용히 지나간다.
    // 삭제 결과를 .select()로 되읽지 않는다 (select 정책이 이미 지워진 행에 걸릴 수 있음).
    const { error } = await this.sb.from('players').delete().eq('room_code', code).eq('id', playerId);
    if (error) throw mapError(error);
    this.sendGame(code, 'players', {});
  }

  async resetRoom(code: string, onlineIds: ReadonlySet<string> | null = null): Promise<Room> {
    await this.getUserId();
    const players = await this.listPlayers(code);
    const plan = planReset(players.map((p) => p.id), onlineIds);
    // 1) 답 전부 삭제 (answers_delete: 방장)  2) 점수 0 (players_update_host)  3) 오프라인 정리 (players_delete)
    const [r1, r2, r3] = await Promise.all([
      this.sb.from('answers').delete().eq('room_code', code),
      plan.keepIds.length > 0
        ? this.sb.from('players').update({ score: 0 }).eq('room_code', code).in('id', plan.keepIds)
        : Promise.resolve({ error: null }),
      plan.removeIds.length > 0
        ? this.sb.from('players').delete().eq('room_code', code).in('id', plan.removeIds)
        : Promise.resolve({ error: null }),
    ]);
    const failed = [r1, r2, r3].find((r) => r.error);
    if (failed?.error) throw mapError(failed.error);
    // 4) 마지막에 대기실로 (참여자는 이 신호로 화면이 바뀐다)
    const room = await this.updateRoom(code, plan.roomPatch); // 'room' 신호 포함
    this.sendGame(code, 'players', {});
    return room;
  }

  async closeRoom(code: string): Promise<void> {
    const uid = await this.getUserId();
    // 방장 확인은 이미 아는 방 행(캐시)으로 한다: 읽기 왕복을 건너뛴다 (최종 판단은 RLS)
    const room = this.roomCache.get(code) ?? (await this.getRoom(code));
    if (!room) return; // 이미 없음
    if (room.host_id !== uid) throw new ApiError('forbidden', t('err.hostOnlyClose'));
    // 1) 삭제 (rooms_delete: 방장). players/answers 는 cascade. 0행이면 RLS에 걸린 것.
    const { data, error } = await this.sb.from('rooms').delete().eq('code', code).select('code');
    if (error) throw mapError(error);
    if (!data || data.length === 0) {
      // 캐시가 낡아 이미 지워진 방일 수 있다: 정말 없으면 조용히 넘어간다
      this.uncacheRoom(code);
      if (!(await this.getRoom(code))) return;
      throw new ApiError('forbidden', t('err.hostOnlyClose'));
    }
    this.uncacheRoom(code);
    // 2) 참여자에게 알린다 (DELETE 의 postgres_changes 는 RLS 때문에 안 갈 수 있다).
    //    받는 쪽은 방이 정말 없는지 다시 읽어 확인하므로, 삭제를 마친 뒤에 보낸다.
    await this.broadcastClosed(code);
  }

  /** 공용 채널(구독 중이면 그대로, 아니면 잠깐 열어서)로 'closed' 를 보낸다. 못 보내도 삭제는 계속한다. */
  private async broadcastClosed(code: string): Promise<void> {
    const entry = this.acquireGame(code);
    try {
      if (!entry.subscribed) {
        await new Promise<void>((resolve) => {
          const done = (ok: boolean) => { if (ok) { entry.statusListeners.delete(done); clearTimeout(t); resolve(); } };
          const t = setTimeout(() => { entry.statusListeners.delete(done); resolve(); }, CLOSE_WAIT_MS);
          entry.statusListeners.add(done);
        });
      }
      if (entry.ch && entry.subscribed) await entry.ch.send({ type: 'broadcast', event: 'closed', payload: { code } });
    } catch { /* 신호 실패는 무시: 참여자는 폴링으로 알게 된다 */ }
    finally { this.releaseGame(code, entry); }
  }

  // ── 방 공용 Broadcast 채널 `game:{CODE}` ──
  // 같은 코드의 구독은 하나를 공유한다(참조 수). 보내기도 같은 채널로.
  private games = new Map<string, GameEntry>();
  private gameClosing = new Map<string, Promise<unknown>>();

  /** auth=false: 로그인 없이 공개 채널만 (TV). 같은 코드의 채널은 하나를 공유한다 */
  private acquireGame(code: string, auth = true): GameEntry {
    let e = this.games.get(code);
    if (!e) {
      const entry: GameEntry = { refs: 0, ch: null, subscribed: false, listeners: new Set(), statusListeners: new Set(), lastBroadcast: {} };
      e = entry;
      this.games.set(code, entry);
      void (async () => {
        if (auth) { try { await this.getUserId(); } catch { return; } }
        await this.gameClosing.get(code); // 같은 topic 의 이전 채널 정리가 끝난 뒤에 연다
        if (this.games.get(code) !== entry) return; // 그 사이 해제됨
        const ch = this.sb.channel(`game:${code}`, { config: { broadcast: { self: false } } });
        entry.ch = ch;
        const dispatch = (ev: RoomEvent) => entry.listeners.forEach((l) => l(ev));
        ch.on('broadcast', { event: 'room' }, ({ payload }) => {
          const room = payload as Room | undefined;
          if (!room || room.code !== code) return;
          entry.lastBroadcast.room = Date.now();
          dispatch({ kind: 'room', room });
        });
        ch.on('broadcast', { event: 'closed' }, ({ payload }) => {
          if ((payload as { code?: string } | undefined)?.code !== code) return;
          dispatch({ kind: 'closed' });
        });
        ch.on('broadcast', { event: 'answer' }, () => {
          entry.lastBroadcast.answers = Date.now();
          dispatch({ kind: 'answers' });
        });
        ch.on('broadcast', { event: 'players' }, () => {
          entry.lastBroadcast.players = Date.now();
          dispatch({ kind: 'players' });
        });
        ch.subscribe((status) => {
          entry.subscribed = status === 'SUBSCRIBED';
          entry.statusListeners.forEach((l) => l(entry.subscribed));
        });
      })();
    }
    e.refs++;
    return e;
  }

  private releaseGame(code: string, entry: GameEntry) {
    if (--entry.refs > 0) return;
    if (this.games.get(code) === entry) this.games.delete(code);
    if (entry.ch) {
      const p = this.sb.removeChannel(entry.ch).catch(() => undefined);
      this.gameClosing.set(code, p);
      entry.ch = null;
    }
    entry.subscribed = false;
  }

  /** 신호 보내기. 채널이 아직 안 붙었으면 건너뛴다 (상대는 postgres_changes/폴링으로 따라온다). */
  private sendGame(code: string, event: 'room' | 'answer' | 'players', payload: unknown) {
    const e = this.games.get(code);
    if (!e?.ch || !e.subscribed) return;
    // 공용 채널은 로그인 없이도 들을 수 있으니 TV 열쇠(display_key)는 싣지 않는다. 받는 쪽은 이미 가진 값을 그대로 쓴다.
    if (event === 'room' && payload && typeof payload === 'object') payload = { ...(payload as object), display_key: undefined };
    void e.ch.send({ type: 'broadcast', event, payload }).catch(() => undefined);
  }

  // realtime-js 는 같은 topic 의 채널을 재사용한다 (두 번째 channel(topic) 은 이미 구독된 같은 객체를 돌려줘서 .on() 이 실패한다).
  // 이제 모든 멤버가 "내 접속 알리기(track)"와 "접속 중인 사람 보기(watch)"를 함께 하므로 코드마다 채널 하나를 참조 수로 공유한다.
  private presenceClosing = new Map<string, Promise<unknown>>();
  private presences = new Map<string, PresenceEntry>();

  private acquirePresence(code: string): PresenceEntry {
    let e = this.presences.get(code);
    if (!e) {
      const entry: PresenceEntry = { refs: 0, ch: null, uid: '', subscribed: false, synced: false, trackers: 0, watchers: new Set() };
      e = entry;
      this.presences.set(code, entry);
      void (async () => {
        try { entry.uid = await this.getUserId(); } catch { return; }
        await this.presenceClosing.get(code); // 같은 topic 의 이전 채널 정리가 끝난 뒤에 연다
        if (this.presences.get(code) !== entry) return; // 그 사이 해제됨
        // presence key = 내 uid → 접속 중인 id는 키 목록만 보면 안다
        const ch = this.sb.channel(`presence:${code}`, { config: { presence: { key: entry.uid } } });
        entry.ch = ch;
        const emit = () => {
          if (!entry.synced) return;
          const ids = new Set(Object.keys(ch.presenceState()));
          entry.watchers.forEach((w) => w(ids));
        };
        ch.on('presence', { event: 'sync' }, () => { entry.synced = true; emit(); })
          .on('presence', { event: 'join' }, emit)
          .on('presence', { event: 'leave' }, emit);
        // 재연결 때마다 SUBSCRIBED 가 다시 오므로 그때마다 track 을 다시 건다
        ch.subscribe((status) => {
          entry.subscribed = status === 'SUBSCRIBED';
          if (entry.subscribed && entry.trackers > 0) void ch.track({ id: entry.uid });
        });
      })();
    }
    e.refs++;
    return e;
  }

  private releasePresence(code: string, entry: PresenceEntry) {
    if (--entry.refs > 0) return;
    if (this.presences.get(code) === entry) this.presences.delete(code);
    if (entry.ch) {
      this.presenceClosing.set(code, this.sb.removeChannel(entry.ch).catch(() => undefined));
      entry.ch = null;
    }
    entry.subscribed = false;
  }

  trackPresence(code: string): () => void {
    let stopped = false;
    const entry = this.acquirePresence(code);
    entry.trackers++;
    const track = () => { if (entry.ch && entry.subscribed && !stopped) void entry.ch.track({ id: entry.uid }); };
    const untrack = () => { if (entry.ch) void entry.ch.untrack(); };
    track();
    window.addEventListener('pagehide', untrack);
    window.addEventListener('pageshow', track);
    return () => {
      stopped = true;
      window.removeEventListener('pagehide', untrack);
      window.removeEventListener('pageshow', track);
      entry.trackers--;
      if (entry.trackers === 0 && entry.ch) void entry.ch.untrack().catch(() => undefined);
      this.releasePresence(code, entry);
    };
  }

  watchPresence(code: string, onChange: (onlineIds: Set<string>) => void): () => void {
    let stopped = false;
    const entry = this.acquirePresence(code);
    const w = (ids: Set<string>) => { if (!stopped) onChange(ids); };
    entry.watchers.add(w);
    // 이미 동기화된 채널을 나중에 붙은 쪽도 바로 한 번 받게 한다
    if (entry.ch && entry.synced) w(new Set(Object.keys(entry.ch.presenceState())));
    return () => {
      stopped = true;
      entry.watchers.delete(w);
      this.releasePresence(code, entry);
    };
  }

  subscribe(code: string, onEvent: (e: RoomEvent) => void, onStatus?: (connected: boolean) => void): () => void {
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    const game = this.acquireGame(code);
    let gameOk = game.subscribed;
    let pgOk = false;
    const report = () => { if (!cancelled) onStatus?.(gameOk && pgOk); };
    const listener = (ev: RoomEvent) => { if (!cancelled) onEvent(ev); };
    const statusListener = (ok: boolean) => { gameOk = ok; report(); };
    game.listeners.add(listener);
    game.statusListeners.add(statusListener);
    // 로그인 토큰이 붙은 뒤에 구독해야 RLS(authenticated)를 통과한 변경을 받는다
    void (async () => {
      try { await this.getUserId(); } catch { return; }
      if (cancelled) return;
      const ch = this.sb.channel(`room:${code}:${Math.random().toString(36).slice(2)}`);
      channel = ch;
      // 보조 경로: 같은 변경을 방금 Broadcast 로 받았다면 또 읽지 않는다
      const watch = (table: string, column: string, kind: 'room' | 'players' | 'answers') =>
        ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: `${column}=eq.${code}` }, (payload) => {
          if (cancelled) return;
          // 방 DELETE: 닫힘 (DELETE 는 필터가 안 먹을 수 있어 old.code 로 한 번 더 확인)
          if (kind === 'room' && payload.eventType === 'DELETE') {
            if ((payload.old as { code?: string } | undefined)?.code === code) onEvent({ kind: 'closed' });
            return;
          }
          const last = game.lastBroadcast[kind];
          if (last && Date.now() - last < DUP_WINDOW_MS) return;
          onEvent({ kind: kind === 'room' ? 'any' : kind });
        });
      watch('rooms', 'code', 'room');
      watch('players', 'room_code', 'players');
      watch('answers', 'room_code', 'answers');
      // 구독이 붙기 전에 놓친 변경을 메우기 위해 연결되면 한 번 더 읽는다
      ch.subscribe((status) => {
        pgOk = status === 'SUBSCRIBED';
        report();
        if (pgOk && !cancelled) onEvent({ kind: 'any' });
      });
    })();
    return () => {
      cancelled = true;
      game.listeners.delete(listener);
      game.statusListeners.delete(statusListener);
      this.releaseGame(code, game);
      if (channel) void this.sb.removeChannel(channel);
    };
  }
}

/** Broadcast 로 받은 뒤 이 시간 안에 온 같은 종류의 postgres_changes 는 중복으로 본다 */
const DUP_WINDOW_MS = 1000;
/** 방 닫기 신호를 보내려고 공용 채널이 붙기를 기다리는 최대 시간 */
const CLOSE_WAIT_MS = 2500;

interface PresenceEntry {
  refs: number;
  ch: RealtimeChannel | null;
  uid: string;
  subscribed: boolean;
  /** 첫 presence sync 를 받았다 (그 전에는 watcher 에게 알리지 않는다) */
  synced: boolean;
  trackers: number;
  watchers: Set<(onlineIds: Set<string>) => void>;
}

interface GameEntry {
  refs: number;
  ch: RealtimeChannel | null;
  subscribed: boolean;
  listeners: Set<(ev: RoomEvent) => void>;
  statusListeners: Set<(ok: boolean) => void>;
  lastBroadcast: Partial<Record<'room' | 'players' | 'answers', number>>;
}

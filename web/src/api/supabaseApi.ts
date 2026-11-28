import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { generateRoomCode, cleanName } from '../game/logic';
import type { Answer, Choice, Player, Room, RoomPatch } from '../game/types';
import { ApiError, type CreateRoomInput, type GameApi } from './GameApi';

/**
 * 실서비스용. supabase/migrations/0001_init.sql 의 테이블/컬럼/RLS와 맞춰 쓴다.
 * - 익명 로그인(세션이 있으면 재사용)으로 auth.uid() 확보
 * - rooms/players/answers: postgres_changes 구독 (RLS를 따르므로 공개 전 남의 답 변경은 안 온다)
 * - service_role 키는 쓰지 않는다 (publishable 키만)
 *
 * 주의: insert 뒤 .select()로 되읽지 않는다. players_select 정책이 같은 문장 안에서
 * 방금 넣은 행을 못 볼 수 있어서, insert와 select를 따로 한다.
 */
type PgError = { code?: string; message: string } | null;

function mapError(e: NonNullable<PgError>): ApiError {
  switch (e.code) {
    case '23505': return new ApiError('conflict', e.message);
    case '23514': return new ApiError('invalid', e.message);
    case '42501': return new ApiError('forbidden', e.message); // RLS 위반
    case 'PGRST116': return new ApiError('not_found', e.message);
    default: return new ApiError('network', e.message);
  }
}

export class SupabaseApi implements GameApi {
  readonly kind = 'supabase' as const;
  private sb: SupabaseClient;
  private uidPromise: Promise<string> | null = null;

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
        if (error || !data.user) throw new ApiError('network', error?.message ?? '익명 로그인에 실패했어요');
        return data.user.id;
      })().catch((e) => {
        this.uidPromise = null; // 다음에 다시 시도
        throw e;
      });
    }
    return this.uidPromise;
  }

  async createRoom(input: CreateRoomInput): Promise<Room> {
    const uid = await this.getUserId();
    for (let i = 0; i < 8; i++) {
      const code = generateRoomCode();
      const { error } = await this.sb.from('rooms').insert({
        code,
        host_id: uid,
        pack_id: input.pack_id,
        per_target: input.per_target,
        level: input.level,
      });
      if (!error) {
        const room = await this.getRoom(code);
        if (room) return room;
        throw new ApiError('not_found', '방을 만들었지만 읽지 못했어요');
      }
      if (error.code !== '23505') throw mapError(error); // 코드 충돌이면 다시 뽑는다
    }
    throw new ApiError('conflict', '방 코드를 만들지 못했어요');
  }

  async getRoom(code: string): Promise<Room | null> {
    await this.getUserId(); // 로그인 전이면 anon 역할이라 테이블 권한이 없다
    const { data, error } = await this.sb.from('rooms').select('*').eq('code', code).maybeSingle();
    if (error) throw mapError(error);
    return (data as Room | null) ?? null;
  }

  async updateRoom(code: string, patch: RoomPatch): Promise<Room> {
    await this.getUserId(); // 로그인 전이면 anon 역할이라 테이블 권한이 없다
    // rooms_update: host_id = auth.uid() 인 행만. 0행이면 RLS에 걸린 것.
    const { data, error } = await this.sb.from('rooms').update(patch).eq('code', code).select();
    if (error) throw mapError(error);
    if (!data || data.length === 0) throw new ApiError('forbidden', '방장만 바꿀 수 있어요');
    return data[0] as Room;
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
    if (!name) throw new ApiError('invalid', '이름은 1~10자로 적어주세요');
    const uid = await this.getUserId();
    const room = await this.getRoom(code);
    if (!room) throw new ApiError('not_found', '방을 찾을 수 없어요');

    const { data: existing, error: e1 } = await this.sb
      .from('players').select('room_code,id,name,score').eq('room_code', code).eq('id', uid).maybeSingle();
    if (e1) throw mapError(e1);
    if (existing) {
      // players_update_self: 이름 바꾸기
      if ((existing as Player).name !== name) {
        const { error } = await this.sb.from('players').update({ name }).eq('room_code', code).eq('id', uid);
        if (error) throw mapError(error);
      }
      return { ...(existing as Player), name };
    }
    // players_insert: id = auth.uid() 이고 방이 lobby일 때만
    if (room.status !== 'lobby') throw new ApiError('forbidden', '이미 시작된 방이에요');
    const { error } = await this.sb.from('players').insert({ room_code: code, id: uid, name });
    if (error) throw mapError(error);
    return { room_code: code, id: uid, name, score: 0 };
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

  async removePlayer(code: string, playerId: string): Promise<void> {
    await this.getUserId(); // 로그인 전이면 anon 역할이라 테이블 권한이 없다
    // players_delete: id = auth.uid() (나가기) 또는 방장 (내보내기). 권한이 없으면 0행이라 조용히 지나간다.
    // 삭제 결과를 .select()로 되읽지 않는다 (select 정책이 이미 지워진 행에 걸릴 수 있음).
    const { error } = await this.sb.from('players').delete().eq('room_code', code).eq('id', playerId);
    if (error) throw mapError(error);
  }

  // realtime-js 는 같은 topic 의 채널을 재사용한다. 이전 채널이 완전히 정리되기 전에 같은 topic 을
  // 다시 열면 이미 구독된 채널이 돌아와 .on() 이 실패하므로, 정리가 끝난 뒤에 새로 연다.
  private presenceClosing = new Map<string, Promise<unknown>>();

  private closePresenceChannel(code: string, ch: RealtimeChannel) {
    const p = this.sb.removeChannel(ch).catch(() => undefined);
    this.presenceClosing.set(code, p);
  }

  trackPresence(code: string): () => void {
    let stopped = false;
    let channel: RealtimeChannel | null = null;
    let uid = '';
    const track = () => { if (channel && !stopped) void channel.track({ id: uid }); };
    const untrack = () => { if (channel) void channel.untrack(); };
    void (async () => {
      uid = await this.getUserId();
      await this.presenceClosing.get(code);
      if (stopped) return;
      // presence key = 내 uid → 방장은 키 목록만 보면 접속 중인 id를 안다
      const ch = this.sb.channel(`presence:${code}`, { config: { presence: { key: uid } } });
      channel = ch;
      // 재연결 때마다 SUBSCRIBED 가 다시 오므로 그때마다 track 을 다시 건다
      ch.subscribe((status) => { if (status === 'SUBSCRIBED') track(); });
    })();
    window.addEventListener('pagehide', untrack);
    window.addEventListener('pageshow', track);
    return () => {
      stopped = true;
      window.removeEventListener('pagehide', untrack);
      window.removeEventListener('pageshow', track);
      if (channel) this.closePresenceChannel(code, channel);
    };
  }

  watchPresence(code: string, onChange: (onlineIds: Set<string>) => void): () => void {
    let stopped = false;
    let channel: RealtimeChannel | null = null;
    void (async () => {
      await this.getUserId();
      await this.presenceClosing.get(code);
      if (stopped) return;
      const ch = this.sb.channel(`presence:${code}`);
      channel = ch;
      const emit = () => { if (!stopped) onChange(new Set(Object.keys(ch.presenceState()))); };
      ch.on('presence', { event: 'sync' }, emit)
        .on('presence', { event: 'join' }, emit)
        .on('presence', { event: 'leave' }, emit)
        .subscribe();
    })();
    return () => {
      stopped = true;
      if (channel) this.closePresenceChannel(code, channel);
    };
  }

  subscribe(code: string, onChange: () => void): () => void {
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    // 로그인 토큰이 붙은 뒤에 구독해야 RLS(authenticated)를 통과한 변경을 받는다
    void (async () => {
      try { await this.getUserId(); } catch { return; }
      if (cancelled) return;
      const ch = this.sb.channel(`room:${code}:${Math.random().toString(36).slice(2)}`);
      channel = ch;
      const watch = (table: string, column: string) =>
        ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: `${column}=eq.${code}` }, () => {
          if (!cancelled) onChange();
        });
      watch('rooms', 'code');
      watch('players', 'room_code');
      watch('answers', 'room_code');
      // 구독이 붙기 전에 놓친 변경을 메우기 위해 연결되면 한 번 더 읽는다
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED' && !cancelled) onChange();
      });
    })();
    return () => {
      cancelled = true;
      if (channel) void this.sb.removeChannel(channel);
    };
  }
}

import { generateRoomCode, cleanName, planReset, isNameTaken, totalScores, duplicateNameMessage } from '../game/logic';
import { t } from '../i18n';
import { generateResultId, parseSnapshot, type ResultSnapshot } from '../game/resultSnapshot';
import type { Answer, Board, Choice, PackContext, Player, RemoteQ, Room, RoomPatch, Status, VerifyResult } from '../game/types';
import { BUNDLE_PRODUCT, PAID_PACKS, isPaidPack, packsOf } from '../billing/catalog';
import { hostAwayMs } from '../hostAway';
import { ApiError, type CreateRoomInput, type GameApi, type RoomEvent } from './GameApi';

/**
 * localStorage + BroadcastChannel 기반 테스트용 백엔드.
 * supabase/migrations/0001_init.sql + 0008_phone_first.sql 의 RLS 규칙을 코드로 흉내 낸다
 * (공개 전에는 방장도 내 답만, round_submissions, get_board, take_over_host, transfer_host).
 * 같은 출처(origin)의 탭끼리 상태를 공유하고, 사용자 id는 탭(sessionStorage)별 uuid.
 */
const PREFIX = 'wul:mock:v2:';
const UID_KEY = 'wul:mock:uid';
const CHANNEL = 'wul-mock';
const PRESENCE_CHANNEL = 'wul-mock-presence';
/** 참여자 탭이 이 간격으로 "접속 중" 신호를 보낸다 */
export const HEARTBEAT_MS = 2000;
/** 이 시간 동안 신호가 없으면 오프라인 */
export const OFFLINE_AFTER_MS = 6000;
type PresenceMsg = { t: 'hb' | 'leave' | 'ping'; code: string; id?: string };

/*
 * 저장 방식: 행마다 localStorage 키 하나 (room:CODE / player:CODE:ID / answer:CODE:ROUND:ID).
 * 통째로 JSON 하나에 읽고-쓰기를 하면, Chrome의 localStorage가 탭(프로세스) 사이에 비동기로
 * 동기화되기 때문에 동시에 쓴 탭의 변경을 덮어쓰는 일이 생긴다. 행 단위 키는 쓰는 주체가
 * 겹치지 않아(답=본인, 방=방장) 이 문제를 피한다.
 */
const rowKey = (kind: 'room' | 'player' | 'answer' | 'purchase', ...parts: string[]) => `${PREFIX}${kind}:${parts.join(':')}`;

function getRow<T>(key: string): T | null {
  const raw = localStorage.getItem(key);
  return raw ? (JSON.parse(raw) as T) : null;
}
function setRow(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value));
}
function listRows<T>(prefix: string): T[] {
  const out: T[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix)) {
      const v = getRow<T>(k);
      if (v) out.push(v);
    }
  }
  return out;
}

/** verify-purchase 가 purchases 에 쓰는 행 (토큰이 기본키, 복원하면 user_id 가 바뀐다) */
interface MockPurchase { purchase_token: string; product_id: string; user_id: string }

/**
 * 유료 팩 질문 흉내 (서버의 pack_questions 대신). 팩마다 30개, 수위 1~3 이 번갈아 나온다.
 * 실제 질문 원문은 저장소에 없다 (Supabase 에만 있다).
 */
export function mockPackQuestions(pack: string): RemoteQ[] {
  return Array.from({ length: 30 }, (_, i) => {
    const n = String(i + 1).padStart(3, '0');
    return {
      id: `${pack}-${n}`,
      level: (i % 3) + 1,
      ko: { a: `${pack} ${n} 에이`, b: `${pack} ${n} 비`, followWrong: `${pack} ${n} 왜?`, followTarget: `${pack} ${n} 정말?` },
      en: { a: `${pack} ${n} A`, b: `${pack} ${n} B`, followWrong: `${pack} ${n} why?`, followTarget: `${pack} ${n} really?` },
    };
  });
}

const STATUSES: Status[] = ['lobby', 'intro', 'choosing', 'reveal', 'talk', 'ended'];

function uuid(): string {
  return crypto.randomUUID();
}
const randomKey = () => uuid().replace(/-/g, '');
const REVEALED: Status[] = ['reveal', 'talk', 'ended'];

type MockMsg = { code: string; ev: RoomEvent };

/**
 * 지연 시뮬레이션: URL 에 `?mock=1&lag=150` 이면 모든 API 호출이 150ms 뒤에 서버에 닿은 것처럼 처리하고
 * (왕복 1회 = lag), 실시간 신호도 같은 시간만큼 늦게 보낸다. 반응성 측정/체감 확인용. 0 이면 꺼짐.
 */
export function mockLagMs(search: string = typeof window === 'undefined' ? '' : window.location.search): number {
  const n = Number(new URLSearchParams(search).get('lag'));
  return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 5000) : 0;
}
/** 방 행에만 붙는 보이지 않는 갱신 번호. 다른 탭의 localStorage 반영이 늦어도 더 새 값을 고르기 위해 쓴다 */
type MockRoom = Room & { _rev?: number };
const revOf = (r: MockRoom | null | undefined) => r?._rev ?? 0;

export class MockApi implements GameApi {
  readonly kind = 'mock' as const;
  private channel = new BroadcastChannel(CHANNEL);
  private listeners = new Set<(room: string, ev: RoomEvent) => void>();
  /** 신호로 받은(또는 내가 쓴) 가장 새로운 방 행 */
  private latest = new Map<string, MockRoom>();
  private latestAt = new Map<string, number>();
  /** getRoom 으로 읽은 방 (peekRoom 용). room() 의 판단에는 쓰지 않는다: 다른 탭 localStorage 반영이 늦어 낡은 값일 수 있다 */
  private peeks = new Map<string, { room: Room; at: number }>();
  private readonly lag = mockLagMs();

  /** 서버까지 가는 시간 (lag 옵션). 쓰기는 이 시간 뒤에 반영된다 */
  private wait(): Promise<void> {
    return this.lag > 0 ? new Promise((r) => setTimeout(r, this.lag)) : Promise.resolve();
  }

  constructor() {
    // Supabase 의 Broadcast 에 해당: 같은 방의 다른 탭에 즉시 신호 (자기 자신에게는 안 옴)
    this.channel.onmessage = (e) => {
      const { code, ev } = e.data as MockMsg;
      if (ev.kind === 'room') this.remember(ev.room as MockRoom);
      if (ev.kind === 'closed') { this.latest.delete(code); this.peeks.delete(code); }
      this.emit(code, ev);
      // 다른 탭의 localStorage 쓰기가 이쪽에 반영되기까지 잠깐 걸릴 수 있어 한 번 더 알린다
      setTimeout(() => this.emit(code, { kind: 'any' }), 150);
    };
  }

  private remember(room: MockRoom) {
    if (revOf(room) >= revOf(this.latest.get(room.code))) {
      this.latest.set(room.code, room);
      this.latestAt.set(room.code, Date.now());
    }
  }

  private emit(room: string, ev: RoomEvent) {
    this.listeners.forEach((l) => l(room, ev));
  }

  /** 다른 탭에는 ev 를 그대로, 이 탭에는 DB 변경 알림(postgres_changes 에 해당)처럼 'any' */
  private notify(code: string, ev: RoomEvent) {
    const send = () => {
      this.channel.postMessage({ code, ev } satisfies MockMsg);
      this.emit(code, { kind: 'any' });
    };
    if (this.lag > 0) setTimeout(send, this.lag); else send();
  }

  async getUserId(): Promise<string> {
    let id = sessionStorage.getItem(UID_KEY);
    if (!id) {
      id = uuid();
      sessionStorage.setItem(UID_KEY, id);
    }
    return id;
  }

  private room(code: string): MockRoom | null {
    const stored = getRow<MockRoom>(rowKey('room', code));
    const mem = this.latest.get(code);
    return mem && revOf(mem) > revOf(stored) ? mem : stored;
  }
  private writeRoom(room: MockRoom): MockRoom {
    const next = { ...room, _rev: revOf(this.room(room.code)) + 1 };
    setRow(rowKey('room', room.code), next);
    this.remember(next);
    return next;
  }
  private players(code: string) {
    return listRows<Player>(rowKey('player', code, ''));
  }
  // ── RLS 도우미 (private.is_room_host / is_room_player 에 해당) ──
  private isHost(code: string, uid: string) {
    return this.room(code)?.host_id === uid;
  }
  private isPlayer(code: string, uid: string) {
    return getRow<Player>(rowKey('player', code, uid)) !== null;
  }

  private checkRoomValues(v: { per_target?: number; level?: number; status?: Status }) {
    if (v.per_target !== undefined && !(Number.isInteger(v.per_target) && v.per_target >= 1 && v.per_target <= 10))
      throw new ApiError('invalid', t('err.perTarget'));
    if (v.level !== undefined && ![1, 2, 3].includes(v.level)) throw new ApiError('invalid', t('err.level'));
    if (v.status !== undefined && !STATUSES.includes(v.status)) throw new ApiError('invalid', t('err.status'));
  }

  async warmUp(): Promise<void> { /* 미리 데울 것이 없다 */ }

  peekRoom(code: string, maxAgeMs?: number): Room | undefined {
    const fresh = (at: number | undefined) => maxAgeMs === undefined || Date.now() - (at ?? 0) <= maxAgeMs;
    const l = this.latest.get(code);
    const p = this.peeks.get(code);
    if (l && fresh(this.latestAt.get(code)) && (!p || revOf(l) >= revOf(p.room))) return l;
    if (p && fresh(p.at)) return p.room;
    return undefined;
  }

  async createRoom(input: CreateRoomInput): Promise<Room> {
    await this.wait();
    const uid = await this.getUserId();
    this.checkRoomValues(input);
    const unlocked = this.guardPack(uid, input.pack_id, [], true); // rooms_pack_guard (INSERT)
    let code = generateRoomCode();
    for (let i = 0; i < 20 && this.room(code); i++) code = generateRoomCode();
    if (this.room(code)) throw new ApiError('conflict', t('err.codeFailed'));
    const room: Room = {
      code,
      host_id: uid, // rooms_insert: host_id = auth.uid()
      status: 'lobby',
      pack_id: input.pack_id,
      per_target: input.per_target,
      level: input.level,
      target_order: [],
      target_index: 0,
      q_index: 0,
      question_id: null,
      round_questions: {},
      display_key: randomKey(), // 0008: 기본값 replace(gen_random_uuid()::text, '-', '')
      host_seen_at: new Date().toISOString(),
      unlocked_packs: unlocked, // 0009: 서버가 관리한다
    };
    this.writeRoom(room);
    this.notify(code, { kind: 'any' });
    return room;
  }

  async getRoom(code: string): Promise<Room | null> {
    await this.wait();
    // rooms_select: 로그인한 누구나 읽을 수 있다
    const room = this.room(code);
    if (room) this.peeks.set(code, { room, at: Date.now() }); // peekRoom 용 (Supabase 구현의 roomCache 와 같은 역할)
    else this.peeks.delete(code);
    return room;
  }

  async updateRoom(code: string, patch: RoomPatch): Promise<Room> {
    await this.wait();
    const uid = await this.getUserId();
    this.checkRoomValues(patch);
    const room = this.room(code);
    if (!room) throw new ApiError('not_found', t('err.roomNotFound'));
    if (room.host_id !== uid) throw new ApiError('forbidden', t('err.hostOnlyUpdate')); // rooms_update
    // rooms_pack_guard (UPDATE): unlocked_packs 는 클라이언트가 못 바꾼다, 유료 팩으로 바꾸려면 보유/이미 열림이어야 한다
    const { unlocked_packs: _ignored, ...clean } = patch as RoomPatch & { unlocked_packs?: string[] };
    void _ignored;
    const unlocked = clean.pack_id !== undefined && clean.pack_id !== room.pack_id
      ? this.guardPack(uid, clean.pack_id, room.unlocked_packs ?? [], false)
      : room.unlocked_packs ?? [];
    const updated = this.writeRoom({ ...room, ...clean, unlocked_packs: unlocked });
    this.notify(code, { kind: 'room', room: updated });
    return updated;
  }

  // ── 유료 팩 (0009) ──
  /** private.owned_packs(uid): purchases 에서 pack_all 이면 전부, 아니면 pack_<id> */
  private ownedPacks(uid: string): string[] {
    const owned = new Set<string>();
    for (const p of listRows<MockPurchase>(rowKey('purchase', ''))) {
      if (p.user_id === uid) for (const id of packsOf(p.product_id)) owned.add(id);
    }
    return PAID_PACKS.filter((id) => owned.has(id));
  }

  /** rooms_pack_guard: 유료 팩이고 아직 안 열렸으면, 보유 중일 때만 열고 아니면 pack_locked */
  private guardPack(uid: string, pack: string, unlocked: string[], _insert: boolean): string[] {
    void _insert;
    if (!isPaidPack(pack) || unlocked.includes(pack)) return unlocked;
    if (this.ownedPacks(uid).includes(pack)) return [...unlocked, pack];
    throw new ApiError('pack_locked', t('err.packLocked'));
  }

  async myPacks(): Promise<string[]> {
    await this.wait();
    return this.ownedPacks(await this.getUserId());
  }

  /** get_pack RPC: 무료면 허용(원문은 서버에 없으니 빈 목록), 내가 산 팩, 또는 방에서 열린 팩 + (방 멤버 | display key) */
  async getPack(pack: string, ctx?: PackContext): Promise<RemoteQ[]> {
    await this.wait();
    if (!isPaidPack(pack)) return [];
    const uid = await this.getUserId();
    let allowed = this.ownedPacks(uid).includes(pack);
    if (!allowed && ctx?.code) {
      const room = this.room(ctx.code);
      if (room && (room.unlocked_packs ?? []).includes(pack)) {
        allowed = this.isPlayer(ctx.code, uid) || room.host_id === uid || (!!ctx.key && ctx.key === room.display_key);
      }
    }
    if (!allowed) throw new ApiError('pack_locked', t('err.packLocked'));
    return mockPackQuestions(pack);
  }

  /**
   * verify-purchase 흉내: 토큰이 'mock-' 로 시작해야 구매로 본다. 'mock-pending-' 은 승인 대기, 'mock-unconfigured-' 는 서버 설정 전.
   * 구매 행은 토큰이 기본키라 복원하면 현재 사용자에게 다시 연결된다.
   */
  async verifyPurchase(productId: string, purchaseToken: string): Promise<VerifyResult> {
    await this.wait();
    const uid = await this.getUserId();
    if (productId !== BUNDLE_PRODUCT && packsOf(productId).length === 0) throw new ApiError('verify_failed', t('pack.payError'));
    if (purchaseToken.startsWith('mock-unconfigured-')) throw new ApiError('not_configured', t('pack.notConfigured'));
    if (purchaseToken.startsWith('mock-pending-')) return { status: 'pending' };
    if (!purchaseToken.startsWith('mock-')) throw new ApiError('not_purchased', t('pack.notPurchased'));
    setRow(rowKey('purchase', purchaseToken), { purchase_token: purchaseToken, product_id: productId, user_id: uid } satisfies MockPurchase);
    return { status: 'ok', packs: this.ownedPacks(uid) };
  }

  /**
   * 공개를 서버 한 번으로: reveal_round RPC(0007_reveal_rpc.sql)와 같은 규칙.
   * 방장 확인 → choosing + round_key 일치 확인 → 대상자가 이번 라운드에 답했는지 확인 →
   * 모든 라운드의 답으로 총점을 다시 계산해 점수 저장(totalScores 와 같다) → status 'reveal'.
   */
  async revealRound(code: string, expectedRoundKey: string): Promise<Room> {
    await this.wait();
    const uid = await this.getUserId();
    const room = this.room(code);
    if (!room) throw new ApiError('not_found', t('err.roomNotFound'));
    if (room.host_id !== uid) throw new ApiError('forbidden', t('err.hostOnlyReveal'));
    const key = `${room.target_index}-${room.q_index}`;
    if (room.status !== 'choosing' || key !== expectedRoundKey) throw new ApiError('conflict', t('err.cannotReveal'));
    const answers = listRows<Answer>(rowKey('answer', code, ''));
    const targetId = room.target_order[room.target_index];
    if (!answers.some((a) => a.round_key === key && a.player_id === targetId)) throw new ApiError('invalid', t('err.targetNotSubmitted'));
    const players = this.players(code);
    const totals = totalScores(room.target_order, players.map((p) => p.id), answers, key);
    for (const p of players) setRow(rowKey('player', code, p.id), { ...p, score: totals[p.id] ?? 0 });
    const updated = this.writeRoom({ ...room, status: 'reveal' });
    this.notify(code, { kind: 'room', room: updated });
    return updated;
  }

  async listPlayers(code: string): Promise<Player[]> {
    await this.wait();
    const uid = await this.getUserId();
    // players_select: 같은 방 참여자 또는 방장
    if (!this.isPlayer(code, uid) && !this.isHost(code, uid)) return [];
    return this.players(code);
  }

  async joinRoom(code: string, rawName: string): Promise<Player> {
    await this.wait();
    const uid = await this.getUserId();
    const name = cleanName(rawName);
    if (!name) throw new ApiError('invalid', t('join.nameInvalid'));
    const room = this.room(code);
    if (!room) throw new ApiError('not_found', t('err.roomNotFound'));
    // players_room_name_unique: 같은 방에서 (공백 정리·대소문자 무시) 같은 이름 금지. 내 행은 제외
    if (isNameTaken(name, this.players(code), uid)) throw new ApiError('duplicate', duplicateNameMessage());
    const key = rowKey('player', code, uid);
    const existing = getRow<Player>(key);
    let player: Player;
    if (existing) {
      player = { ...existing, name }; // players_update_self
    } else {
      // players_insert: id = auth.uid() and room_status = 'lobby'
      if (room.status !== 'lobby') throw new ApiError('forbidden', t('err.alreadyStarted'));
      player = { room_code: code, id: uid, name, score: 0 };
    }
    setRow(key, player);
    this.notify(code, { kind: 'players' });
    return player;
  }

  async setScores(code: string, scores: Record<string, number>): Promise<void> {
    await this.wait();
    const uid = await this.getUserId();
    if (!this.isHost(code, uid)) throw new ApiError('forbidden', t('err.hostOnlyScore')); // players_update_host
    for (const p of this.players(code)) {
      if (p.id in scores) setRow(rowKey('player', code, p.id), { ...p, score: scores[p.id] });
    }
    this.notify(code, { kind: 'players' });
  }

  async submitAnswer(code: string, key: string, choice: Choice): Promise<void> {
    await this.wait();
    const uid = await this.getUserId();
    if (choice !== 'A' && choice !== 'B') throw new ApiError('invalid', t('err.choice'));
    const room = this.room(code);
    // answers_insert: 참여자 + choosing + 현재 round_key
    if (!room || !this.isPlayer(code, uid)) throw new ApiError('forbidden', t('err.playerOnlyAnswer'));
    if (room.status !== 'choosing') throw new ApiError('forbidden', t('err.cannotAnswer'));
    if (key !== `${room.target_index}-${room.q_index}`) throw new ApiError('forbidden', t('err.pastQuestion'));
    const k = rowKey('answer', code, key, uid);
    if (localStorage.getItem(k)) throw new ApiError('conflict', t('err.alreadySubmitted'));
    setRow(k, { room_code: code, round_key: key, player_id: uid, choice } satisfies Answer);
    this.notify(code, { kind: 'answers' });
  }

  /** answers_select (0008): 내 답은 언제나 / 공개(reveal/talk/ended) 이후에는 방 멤버(방장 포함)가 전부. 공개 전에는 방장도 남의 답을 못 본다 */
  private canSeeAnswer(room: Room, uid: string, a: Answer): boolean {
    if (a.player_id === uid) return true;
    return REVEALED.includes(room.status) && (this.isPlayer(room.code, uid) || room.host_id === uid);
  }

  async listAnswers(code: string, key: string): Promise<Answer[]> {
    await this.wait();
    const uid = await this.getUserId();
    const room = this.room(code);
    if (!room) return [];
    return listRows<Answer>(rowKey('answer', code, key, '')).filter((a) => this.canSeeAnswer(room, uid, a));
  }

  async listAllAnswers(code: string): Promise<Answer[]> {
    await this.wait();
    const uid = await this.getUserId();
    const room = this.room(code);
    if (!room) return [];
    return listRows<Answer>(rowKey('answer', code, '')).filter((a) => this.canSeeAnswer(room, uid, a));
  }

  /** 현재 라운드에 답을 낸 (지금 방에 있는) 참여자 id: 선택지는 담지 않는다 */
  private submittedIds(code: string, room: Room): string[] {
    const key = `${room.target_index}-${room.q_index}`;
    const here = new Set(this.players(code).map((p) => p.id));
    return listRows<Answer>(rowKey('answer', code, key, '')).map((a) => a.player_id).filter((id) => here.has(id));
  }

  /** round_submissions RPC: 방 멤버 또는 방장만 */
  async roundSubmissions(code: string): Promise<string[]> {
    await this.wait();
    const uid = await this.getUserId();
    const room = this.room(code);
    if (!room) throw new ApiError('not_found', t('err.roomNotFound'));
    if (!this.isPlayer(code, uid) && room.host_id !== uid) throw new ApiError('forbidden', t('err.playerOnlyView'));
    return this.submittedIds(code, room);
  }

  /** get_board RPC: 로그인 없이, 코드 + display_key 가 맞을 때만. 답은 공개 이후에만 담는다 */
  async getBoard(code: string, key: string): Promise<Board | null> {
    await this.wait();
    const room = this.room(code);
    if (!room || !key || room.display_key !== key) return null;
    const { display_key: _drop, ...rest } = room as MockRoom;
    void _drop;
    const { _rev: _r, ...publicRoom } = rest as MockRoom;
    void _r;
    return {
      room: publicRoom as Room,
      players: this.players(code).map((p) => ({ room_code: code, id: p.id, name: p.name, score: p.score })),
      submitted: this.submittedIds(code, room),
      answers: REVEALED.includes(room.status) ? listRows<Answer>(rowKey('answer', code, '')) : [],
    };
  }

  subscribeSignals(code: string, onSignal: () => void, onStatus?: (connected: boolean) => void): () => void {
    return this.subscribe(code, () => onSignal(), onStatus);
  }

  /** host_heartbeat RPC: 방장이 아니면 아무 일도 안 한다. 알림은 보내지 않는다 (조용한 갱신) */
  async hostHeartbeat(code: string): Promise<void> {
    const uid = await this.getUserId();
    const room = this.room(code);
    if (!room || room.host_id !== uid) return;
    this.writeRoom({ ...room, host_seen_at: new Date().toISOString() });
  }

  /** take_over_host RPC: 참여자만, 방장이 awayMs 넘게 안 보일 때만 */
  async takeOverHost(code: string): Promise<Room> {
    await this.wait();
    const uid = await this.getUserId();
    const room = this.room(code);
    if (!room) throw new ApiError('not_found', t('err.roomNotFound'));
    if (!this.isPlayer(code, uid)) throw new ApiError('forbidden', t('err.playerOnlyTakeOver'));
    if (room.host_id === uid) return room;
    const seen = room.host_seen_at ? Date.parse(room.host_seen_at) : 0;
    if (Date.now() - seen <= hostAwayMs()) throw new ApiError('conflict', t('err.hostStillHere'));
    const updated = this.writeRoom({ ...room, host_id: uid, host_seen_at: new Date().toISOString() });
    this.notify(code, { kind: 'room', room: updated });
    return updated;
  }

  /** transfer_host RPC: 현재 방장만, 받는 사람은 참여자여야 한다 */
  async transferHost(code: string, playerId: string): Promise<Room> {
    await this.wait();
    const uid = await this.getUserId();
    const room = this.room(code);
    if (!room) throw new ApiError('not_found', t('err.roomNotFound'));
    if (room.host_id !== uid) throw new ApiError('forbidden', t('err.hostOnlyTransfer'));
    if (!this.isPlayer(code, playerId)) throw new ApiError('invalid', t('err.notPlayer'));
    if (playerId === room.host_id) return room;
    const updated = this.writeRoom({ ...room, host_id: playerId, host_seen_at: new Date().toISOString() });
    this.notify(code, { kind: 'room', room: updated });
    return updated;
  }

  async createResult(roomCode: string, payload: ResultSnapshot): Promise<string> {
    await this.wait();
    const uid = await this.getUserId();
    // results_insert_host: 내 방에 대해서만
    if (!this.isHost(roomCode, uid)) throw new ApiError('forbidden', t('err.hostOnlyResult'));
    let id = generateResultId();
    for (let i = 0; i < 6 && localStorage.getItem(`${PREFIX}result:${id}`) !== null; i++) id = generateResultId();
    setRow(`${PREFIX}result:${id}`, { id, created_at: new Date().toISOString(), room_code: roomCode, host_id: uid, payload });
    return id;
  }

  async getResult(id: string): Promise<ResultSnapshot | null> {
    await this.wait();
    // get_result RPC: 로그인 없이, id 를 아는 사람만
    const row = getRow<{ payload: unknown }>(`${PREFIX}result:${id}`);
    return row ? parseSnapshot(row.payload) : null;
  }

  async removePlayer(code: string, playerId: string): Promise<void> {
    await this.wait();
    const uid = await this.getUserId();
    // players_delete: 본인 또는 방장
    if (uid !== playerId && !this.isHost(code, uid)) throw new ApiError('forbidden', t('err.cannotKick'));
    const key = rowKey('player', code, playerId);
    if (localStorage.getItem(key) === null) return;
    localStorage.removeItem(key);
    this.notify(code, { kind: 'players' });
  }

  async resetRoom(code: string, onlineIds: ReadonlySet<string> | null = null): Promise<Room> {
    await this.wait();
    const uid = await this.getUserId();
    const room = this.room(code);
    if (!room) throw new ApiError('not_found', t('err.roomNotFound'));
    if (room.host_id !== uid) throw new ApiError('forbidden', t('err.hostOnlyRestart'));
    const players = this.players(code);
    const plan = planReset(players.map((p) => p.id), onlineIds);
    // 1) 답 전부 삭제 (answers_delete: 방장)
    const prefix = rowKey('answer', code, '');
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) doomed.push(k);
    }
    doomed.forEach((k) => localStorage.removeItem(k));
    // 2) 점수 0 (players_update_host)  3) 오프라인 정리 (players_delete)
    for (const p of players) {
      if (plan.removeIds.includes(p.id)) localStorage.removeItem(rowKey('player', code, p.id));
      else setRow(rowKey('player', code, p.id), { ...p, score: 0 });
    }
    // 4) 대기실로
    const updated = this.writeRoom({ ...room, ...plan.roomPatch });
    this.notify(code, { kind: 'room', room: updated });
    return updated;
  }

  async closeRoom(code: string): Promise<void> {
    await this.wait();
    const uid = await this.getUserId();
    const room = this.room(code);
    if (!room) return; // 이미 없음
    if (room.host_id !== uid) throw new ApiError('forbidden', t('err.hostOnlyClose')); // rooms_delete
    // players/answers 는 cascade 로 같이 지워진다
    const prefixes = [rowKey('room', code), rowKey('player', code, ''), rowKey('answer', code, '')];
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && prefixes.some((p) => (p === rowKey('room', code) ? k === p : k.startsWith(p)))) doomed.push(k);
    }
    doomed.forEach((k) => localStorage.removeItem(k));
    this.latest.delete(code);
    this.peeks.delete(code);
    this.notify(code, { kind: 'closed' });
  }

  /** BroadcastChannel 하트비트(2초). 탭을 닫으면(pagehide) leave 신호, 그래도 6초 신호가 없으면 오프라인 */
  trackPresence(code: string): () => void {
    const id = sessionStorage.getItem(UID_KEY) ?? '';
    const ch = new BroadcastChannel(PRESENCE_CHANNEL);
    const send = (t: PresenceMsg['t']) => ch.postMessage({ t, code, id } satisfies PresenceMsg);
    const beat = () => send('hb');
    ch.onmessage = (e) => {
      const m = e.data as PresenceMsg;
      if (m.t === 'ping' && m.code === code) beat();
    };
    const timer = setInterval(beat, HEARTBEAT_MS);
    const onHide = () => send('leave');
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', beat);
    beat();
    return () => {
      clearInterval(timer);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('pageshow', beat);
      send('leave');
      ch.close();
    };
  }

  watchPresence(code: string, onChange: (onlineIds: Set<string>) => void): () => void {
    const ch = new BroadcastChannel(PRESENCE_CHANNEL);
    const lastSeen = new Map<string, number>();
    let last = '';
    let ready = false;
    const emit = (force = false) => {
      const now = Date.now();
      for (const [id, t] of lastSeen) if (now - t > OFFLINE_AFTER_MS) lastSeen.delete(id);
      const ids = [...lastSeen.keys()].sort();
      const sig = ids.join(',');
      if (!ready || (!force && sig === last)) return;
      last = sig;
      onChange(new Set(ids));
    };
    ch.onmessage = (e) => {
      const m = e.data as PresenceMsg;
      if (m.code !== code || !m.id) return;
      if (m.t === 'hb') lastSeen.set(m.id, Date.now());
      else if (m.t === 'leave') lastSeen.delete(m.id);
      else return;
      emit();
    };
    const timer = setInterval(() => emit(), 1000);
    // 이미 접속 중인 참여자에게 바로 신호를 달라고 하고, 잠깐 모은 뒤 첫 결과를 알린다
    ch.postMessage({ t: 'ping', code } satisfies PresenceMsg);
    const first = setTimeout(() => {
      ready = true;
      emit(true);
    }, 600);
    return () => {
      clearInterval(timer);
      clearTimeout(first);
      ch.close();
    };
  }

  subscribe(code: string, onEvent: (e: RoomEvent) => void, onStatus?: (connected: boolean) => void): () => void {
    const l = (room: string, ev: RoomEvent) => {
      if (room === code) onEvent(ev);
    };
    this.listeners.add(l);
    onStatus?.(true); // BroadcastChannel 은 항상 연결된 것으로 본다
    return () => this.listeners.delete(l);
  }
}

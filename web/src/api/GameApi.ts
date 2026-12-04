import type { ResultSnapshot } from '../game/resultSnapshot';
import type { Answer, Board, Choice, PackContext, Player, RemoteQ, Room, RoomPatch, VerifyResult } from '../game/types';

export type ApiErrorCode =
  | 'not_found'   // 방/행이 없음
  | 'forbidden'   // RLS가 막음 (방장이 아님, 상태가 안 맞음 등)
  | 'conflict'    // 이미 있음 (방 코드 중복, 이미 제출)
  | 'duplicate'   // 같은 방에 같은 닉네임이 있음
  | 'invalid'     // 체크 제약 위반 (이름 길이 등)
  | 'unsupported' // 서버에 필요한 함수가 아직 없음 (마이그레이션 0008 전)
  | 'pack_locked' // 잠긴 유료 팩 (get_pack 거절, 방 팩 변경 거절)
  | 'not_configured' // 결제 서버 설정 전 (verify-purchase 503)
  | 'not_purchased' // Play 에서 구매 완료로 확인되지 않음
  | 'verify_failed' // 구매 확인 중 그 밖의 오류
  | 'network';

export class ApiError extends Error {
  constructor(public code: ApiErrorCode, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * 실시간 신호. 'room'은 방장이 보낸 갱신된 rooms 행 전체(바로 반영),
 * 'answers'/'players'는 해당 데이터만 다시 읽으라는 뜻, 'any'는 무엇이 바뀌었는지 모를 때(다 읽기).
 */
export type RoomEvent =
  | { kind: 'room'; room: Room }
  | { kind: 'answers' }
  | { kind: 'players' }
  /** 방이 닫혔어요(방장이 닫음/삭제됨). 받은 쪽은 room = null 로 본다. */
  | { kind: 'closed' }
  | { kind: 'any' };

export interface CreateRoomInput {
  pack_id: string;
  per_target: number;
  level: number;
}

/**
 * UI는 이 인터페이스만 쓴다. 구현: SupabaseApi(실서비스), MockApi(테스트/오프라인).
 * 모든 조회는 RLS 규칙을 따른다: 공개 전에는 남의 답을 방장만 볼 수 있다.
 */
export interface GameApi {
  readonly kind: 'supabase' | 'mock';
  /** 현재 사용자 id (Supabase: 익명 로그인 uid, Mock: 탭별 uuid) */
  getUserId(): Promise<string>;

  /**
   * 홈 화면에 있는 동안 미리 데운다 (토큰 갱신, DB 연결, 실시간 소켓). 실패해도 던지지 않는다.
   */
  warmUp(): Promise<void>;
  /** 이 탭이 마지막으로 알고 있는 방 (createRoom/updateRoom 결과). 없으면 undefined. 화면을 바로 그리는 용도. */
  peekRoom?(code: string, maxAgeMs?: number): Room | undefined;

  createRoom(input: CreateRoomInput): Promise<Room>;
  getRoom(code: string): Promise<Room | null>;
  /** 방장만 가능 */
  updateRoom(code: string, patch: RoomPatch): Promise<Room>;

  /**
   * 방장: 공개를 한 번의 서버 호출로 (RPC reveal_round). 방장/choosing/round_key 를 확인하고,
   * 모든 라운드의 답으로 총점을 다시 계산해 점수를 저장한 뒤 방을 'reveal' 로 바꿔 갱신된 행을 돌려준다.
   * 서버에 함수가 아직 없으면(마이그레이션 0007 전) 예전 3단계(읽기 → 점수 → 방 갱신)로 대신한다.
   */
  revealRound(code: string, expectedRoundKey: string): Promise<Room>;

  /**
   * 이번 라운드에 답을 낸 참여자 id (선택지는 알려주지 않는다). 방 멤버/방장만.
   * 서버 RPC round_submissions (0008). 아직 없으면 읽을 수 있는 답에서 대신 센다 (옛 DB 대체: 0008 적용 뒤 제거).
   */
  roundSubmissions(code: string): Promise<string[]>;

  /**
   * TV(큰 화면)용: 방 코드 + display_key 로 방/참여자/제출 현황/(공개 후) 답을 읽는다. 로그인·방 참여 불필요.
   * 열쇠가 틀리거나 방이 없으면 null. 서버에 함수가 없으면 'unsupported' 오류.
   */
  getBoard(code: string, key: string): Promise<Board | null>;
  /**
   * TV용 신호 구독: 로그인 없이 공개 Broadcast 채널만 듣는다. 무엇이든 바뀌었다는 신호가 올 때마다 onSignal.
   * onStatus: 연결 정상 여부 (정상이 아니면 호출 쪽이 폴링을 촘촘히). 반환값으로 해제.
   */
  subscribeSignals(code: string, onSignal: () => void, onStatus?: (connected: boolean) => void): () => void;

  /** 방장 화면이 열려 있다는 신호 (15초마다). 방장이 아니거나 서버에 함수가 없으면 조용히 넘어간다. */
  hostHeartbeat(code: string): Promise<void>;
  /** 방장이 45초 넘게 안 보일 때 참여자가 진행을 맡는다 (take_over_host). 아직 접속 중이면 conflict. */
  takeOverHost(code: string): Promise<Room>;
  /** 방장이 다른 참여자에게 진행을 넘긴다 (transfer_host). */
  transferHost(code: string, playerId: string): Promise<Room>;

  /** 같은 방 사람/방장만 볼 수 있다 */
  listPlayers(code: string): Promise<Player[]>;
  /** 대기실(lobby)에서만 새로 입장. 이미 입장했다면 이름만 바꾼다. */
  joinRoom(code: string, name: string): Promise<Player>;
  /** 방장이 점수 저장 */
  setScores(code: string, scores: Record<string, number>): Promise<void>;

  /** 선택 중(choosing)이고 현재 round_key일 때만 가능. 이미 냈으면 conflict. */
  submitAnswer(code: string, roundKey: string, choice: Choice): Promise<void>;
  /** 공개 전: 누구나(방장도) 내 답만 / 공개(reveal/talk/ended) 이후: 방 멤버(방장 포함)는 전부 */
  listAnswers(code: string, roundKey: string): Promise<Answer[]>;

  /** 이 방의 모든 라운드 답 중 RLS상 볼 수 있는 것만 (공개 전에는 내 답뿐, 공개 후 전부). */
  listAllAnswers(code: string): Promise<Answer[]>;

  /**
   * 참여자 행 삭제. RLS players_delete: 본인(나가기) 또는 방장(내보내기).
   * 이미 없으면 조용히 넘어간다.
   */
  removePlayer(code: string, playerId: string): Promise<void>;

  /**
   * "한 판 더": 방장이 같은 멤버로 대기실부터 다시. answers 전부 삭제, 모든 score=0,
   * onlineIds 에 없는(오프라인) 참여자 정리(null이면 아무도 안 지움), rooms 를 lobby 로.
   * 갱신된 rooms 행을 돌려준다.
   */
  resetRoom(code: string, onlineIds?: ReadonlySet<string> | null): Promise<Room>;

  /**
   * 방 닫기: 방장이 방을 삭제한다 (players/answers 는 cascade). 먼저 참여자에게 'closed' 신호를 보낸다.
   * 방이 이미 없으면 조용히 넘어간다. 방장이 아니면 forbidden.
   */
  closeRoom(code: string): Promise<void>;

  /** 방장: 결과 스냅샷을 저장하고 id 를 돌려준다 (방장이 아니면 forbidden). 저장 뒤 rooms.result_id 에 적는 것은 호출 쪽 몫. */
  createResult(roomCode: string, payload: ResultSnapshot): Promise<string>;
  /** 결과 페이지용: id 로 스냅샷 조회. 로그인 없이도 되고, 없으면(90일 지남/잘못된 id) null */
  getResult(id: string): Promise<ResultSnapshot | null>;

  /**
   * 방/참여자/답이 바뀔 때마다 onEvent. onStatus: 실시간 연결이 정상(true)인지 알린다
   * (정상이 아니면 호출 쪽이 폴링을 촘촘히 한다). 반환값으로 구독 해제.
   */
  subscribe(code: string, onEvent: (e: RoomEvent) => void, onStatus?: (connected: boolean) => void): () => void;

  /** 참여자 화면이 입장 후 호출: "나 지금 접속 중"을 알린다. 반환값으로 중단(나감). */
  trackPresence(code: string): () => void;
  /**
   * 접속 중인 참여자(방장 포함) id 집합이 바뀔 때마다 onChange. 모든 멤버가 쓴다 (방장이 비웠는지 알아야 해서).
   * 첫 동기화 전에는 호출하지 않는다(그동안은 모두 접속 중으로 본다). 반환값으로 해제.
   */
  watchPresence(code: string, onChange: (onlineIds: Set<string>) => void): () => void;

  /** 내가 가진 유료 팩 id (RPC my_packs). 서버에 함수가 없으면 빈 배열 */
  myPacks(): Promise<string[]>;
  /**
   * 유료 팩 질문 전체 (RPC get_pack): 한국어 + 영어. 내가 산 팩이거나, ctx 의 방에서 열린 팩이고
   * (방 멤버이거나 key 가 그 방의 display_key) 일 때만. 아니면 ApiError('pack_locked').
   */
  getPack(pack: string, ctx?: PackContext): Promise<RemoteQ[]>;
  /**
   * Play 구매를 서버에 확인시켜 현재 계정에 연결한다 (Edge Function verify-purchase).
   * ok: 보유 팩 목록 / pending: 결제 승인 대기. 실패하면 ApiError('not_configured' | 'not_purchased' | 'verify_failed' | 'network').
   */
  verifyPurchase(productId: string, purchaseToken: string): Promise<VerifyResult>;
}

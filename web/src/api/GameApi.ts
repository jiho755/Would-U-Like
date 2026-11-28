import type { Answer, Choice, Player, Room, RoomPatch } from '../game/types';

export type ApiErrorCode =
  | 'not_found'   // 방/행이 없음
  | 'forbidden'   // RLS가 막음 (방장이 아님, 상태가 안 맞음 등)
  | 'conflict'    // 이미 있음 (방 코드 중복, 이미 제출)
  | 'invalid'     // 체크 제약 위반 (이름 길이 등)
  | 'network';

export class ApiError extends Error {
  constructor(public code: ApiErrorCode, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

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

  createRoom(input: CreateRoomInput): Promise<Room>;
  getRoom(code: string): Promise<Room | null>;
  /** 방장만 가능 */
  updateRoom(code: string, patch: RoomPatch): Promise<Room>;

  /** 같은 방 사람/방장만 볼 수 있다 */
  listPlayers(code: string): Promise<Player[]>;
  /** 대기실(lobby)에서만 새로 입장. 이미 입장했다면 이름만 바꾼다. */
  joinRoom(code: string, name: string): Promise<Player>;
  /** 방장이 점수 저장 */
  setScores(code: string, scores: Record<string, number>): Promise<void>;

  /** 선택 중(choosing)이고 현재 round_key일 때만 가능. 이미 냈으면 conflict. */
  submitAnswer(code: string, roundKey: string, choice: Choice): Promise<void>;
  /** 방장: 전부 / 참여자: 내 답, 공개(reveal/talk/ended) 이후엔 전부 */
  listAnswers(code: string, roundKey: string): Promise<Answer[]>;

  /** 방장: 이 방의 모든 라운드 답 (총점 재계산용). 참여자는 RLS상 볼 수 있는 것만. */
  listAllAnswers(code: string): Promise<Answer[]>;

  /**
   * 참여자 행 삭제. RLS players_delete: 본인(나가기) 또는 방장(내보내기).
   * 이미 없으면 조용히 넘어간다.
   */
  removePlayer(code: string, playerId: string): Promise<void>;

  /** 방/참여자/답이 바뀔 때마다 호출. 반환값으로 구독 해제. */
  subscribe(code: string, onChange: () => void): () => void;

  /** 참여자 화면이 입장 후 호출: "나 지금 접속 중"을 알린다. 반환값으로 중단(나감). */
  trackPresence(code: string): () => void;
  /**
   * 방장 화면이 호출: 접속 중인 참여자 id 집합이 바뀔 때마다 onChange.
   * 첫 동기화 전에는 호출하지 않는다(그동안은 모두 접속 중으로 본다). 반환값으로 해제.
   */
  watchPresence(code: string, onChange: (onlineIds: Set<string>) => void): () => void;
}

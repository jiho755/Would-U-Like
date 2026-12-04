export type Status = 'lobby' | 'intro' | 'choosing' | 'reveal' | 'talk' | 'ended';
export type Choice = 'A' | 'B';

export interface Question {
  id: string;
  pack: string;
  level: 1 | 2 | 3;
  a: string;
  b: string;
  followWrong: string;
  followTarget: string;
}

/** rooms 테이블 행 (camelCase 변환 없이 DB 컬럼 이름 그대로) */
export interface Room {
  code: string;
  host_id: string;
  status: Status;
  pack_id: string;
  per_target: number;
  level: number;
  target_order: string[];
  target_index: number;
  q_index: number;
  question_id: string | null;
  /** 라운드별 질문 기록 { "<roundKey>": "<questionId>" }. 마이그레이션 0004 전의 DB에서는 없을 수 있다 */
  round_questions?: Record<string, string> | null;
  /** 결과 페이지 id (마이그레이션 0005). 게임이 끝나고 방장이 결과를 저장하면 채워지고, 한 판 더에서 비워진다 */
  result_id?: string | null;
  /** TV(큰 화면) 읽기 열쇠 (마이그레이션 0008). 그 전의 DB에서는 없다 */
  display_key?: string;
  /** 방장 화면이 마지막으로 열려 있던 시각 (host_heartbeat, 마이그레이션 0008) */
  host_seen_at?: string | null;
  /** 이 방에서 열린 유료 팩 (마이그레이션 0009, 서버가 관리한다. 방장이 바뀌어도 남는다). 그 전의 DB에서는 없다 */
  unlocked_packs?: string[];
}

/** 질문 문구 한 벌 (get_pack 의 ko/en) */
export interface RemoteQText {
  a: string;
  b: string;
  followWrong: string;
  followTarget: string;
}
/** get_pack 이 돌려주는 질문 한 개 (한국어 + 영어 번역) */
export interface RemoteQ {
  id: string;
  level: number;
  ko: RemoteQText;
  en: RemoteQText | null;
}
/** get_pack 접근 근거: 방 코드(+ TV 는 display key) */
export interface PackContext {
  code?: string;
  key?: string;
}
/** verify-purchase 결과 */
export type VerifyResult = { status: 'ok'; packs: string[] } | { status: 'pending' };

export interface Player {
  room_code: string;
  id: string;
  name: string;
  score: number;
}

/** TV 화면용 읽기 전용 묶음 (get_board). answers 는 공개 이후(reveal/talk/ended)에만 채워진다 */
export interface Board {
  room: Room;
  players: Player[];
  /** 현재 라운드에 답을 낸 참여자 id (선택지는 없다) */
  submitted: string[];
  answers: Answer[];
}

export interface Answer {
  room_code: string;
  round_key: string;
  player_id: string;
  choice: Choice;
}

/** 방장이 바꿀 수 있는 rooms 컬럼 */
export type RoomPatch = Partial<
  Pick<
    Room,
    'status' | 'pack_id' | 'per_target' | 'level' | 'target_order' | 'target_index' | 'q_index' | 'question_id' | 'round_questions' | 'result_id'
  >
>;

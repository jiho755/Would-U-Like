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
}

export interface Player {
  room_code: string;
  id: string;
  name: string;
  score: number;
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

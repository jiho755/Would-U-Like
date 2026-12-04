import { appName } from '../brand';
import { coWinnerLabel, highlightLabel, noWinnerHeadline, winnerHeadline, type Awards, type Highlight } from './awards';
import { getLang, t, tIn, type Lang } from '../i18n';
import { getQuestionAsync, levelLabel as levelLabelOf, packLabel as packLabelOf } from './questions';
import type { Choice, Room } from './types';

/**
 * 결과 페이지(#/r/:id)에 필요한 모든 것을 얼려 둔 JSON. 플레이어 id 없이 이름만 담는다.
 * 서버(results.payload)에 그대로 저장되고, 링크를 연 사람은 이것만으로 화면을 그린다.
 */
export interface ResultSnapshot {
  v: 1;
  appName: string;
  /** 저장할 때의 언어 (없으면 ko). 보는 사람 언어와 다르면 id 로 다시 번역한다 */
  lang?: Lang;
  /** ISO 시각 */
  createdAt: string;
  packId: string;
  packLabel: string;
  level: number;
  levelLabel: string;
  perTarget: number;
  playerCount: number;
  winner: { names: string[]; score: number; coWinner: boolean; noWinner: boolean };
  ranking: { rank: number; name: string; score: number }[];
  highlights: {
    kind: 'fooled' | 'telepathy';
    label: string;
    /** 질문 id (다른 언어로 다시 읽기용, 옛 스냅샷에는 없다) */
    questionId?: string;
    targetName: string;
    targetChoice: Choice;
    choiceText: string;
    a: string;
    b: string;
    guessers: number;
    correctCount: number;
  }[];
}

export interface SnapshotLabels {
  packLabel: (id: string) => string;
  levelLabel: (level: number) => string;
}

/** Awards + 방 설정 → 스냅샷 (순수) */
export function buildResultSnapshot(
  awards: Awards,
  room: Pick<Room, 'pack_id' | 'level' | 'per_target'>,
  createdAt: Date,
  labels: SnapshotLabels,
): ResultSnapshot {
  const noWinner = awards.winnerNames.length === 0;
  return {
    v: 1,
    appName: appName(),
    lang: getLang(),
    createdAt: createdAt.toISOString(),
    packId: room.pack_id,
    packLabel: labels.packLabel(room.pack_id),
    level: room.level,
    levelLabel: labels.levelLabel(room.level),
    perTarget: room.per_target,
    playerCount: awards.players.length,
    winner: {
      names: [...awards.winnerNames],
      score: noWinner ? 0 : awards.players[0]?.score ?? 0,
      coWinner: awards.isTie,
      noWinner,
    },
    ranking: awards.players.map((p) => ({ rank: p.rank, name: p.name, score: p.score })),
    highlights: awards.highlights.map((h) => ({
      kind: h.kind, label: h.label, ...(h.questionId ? { questionId: h.questionId } : {}), targetName: h.targetName, targetChoice: h.targetChoice,
      choiceText: h.choiceText, a: h.a, b: h.b, guessers: h.guessers, correctCount: h.correctCount,
    })),
  };
}

/** 서버에서 받은 값이 쓸 만한 스냅샷인지 (버전/모양 확인). 아니면 null */
export function parseSnapshot(raw: unknown): ResultSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<ResultSnapshot>;
  if (s.v !== 1 || !s.winner || !Array.isArray(s.ranking) || !Array.isArray(s.highlights)) return null;
  if (!Array.isArray(s.winner.names)) return null;
  return s as ResultSnapshot;
}

/**
 * 보는 사람 언어(lang)가 스냅샷 언어와 다르면 라벨은 id/kind 로, 질문 문구는 questionId 로 그 언어에서 다시 읽어 바꾼다.
 * 이름(닉네임)은 사용자 입력이라 그대로. 어느 단계든 실패하면 저장된 문구를 쓴다 (절대 던지지 않는다).
 */
export async function localizeSnapshot(snap: ResultSnapshot, lang: Lang): Promise<ResultSnapshot> {
  if ((snap.lang ?? 'ko') === lang) return snap;
  try {
    const knownPack = packLabelOf(snap.packId, lang) !== snap.packId;
    const lvl = levelLabelOf(snap.level, lang);
    const highlights = await Promise.all(snap.highlights.map(async (h) => {
      const base = { ...h, label: highlightLabel(h.kind, lang) };
      if (!h.questionId) return base;
      try {
        const q = await getQuestionAsync(h.questionId, lang);
        return q ? { ...base, a: q.a, b: q.b, choiceText: h.targetChoice === 'A' ? q.a : q.b } : base;
      } catch { return base; }
    }));
    return {
      ...snap,
      lang,
      appName: tIn(lang, 'brand.name'),
      packLabel: knownPack ? packLabelOf(snap.packId, lang) : snap.packLabel,
      levelLabel: lvl || snap.levelLabel,
      highlights,
    };
  } catch {
    return snap;
  }
}

/** 기존 화면 컴포넌트(WinnerCard/AwardRanking/Highlights)와 결과 카드 이미지를 재사용하기 위한 변환 */
export function snapshotToAwards(s: ResultSnapshot): Awards {
  const noWinner = s.winner.noWinner || s.winner.names.length === 0;
  return {
    winnerIds: s.winner.names.map((_, i) => `w${i}`),
    winnerNames: s.winner.names,
    isTie: s.winner.coWinner,
    headline: noWinner ? noWinnerHeadline() : winnerHeadline(),
    subline: s.winner.coWinner ? coWinnerLabel() : null,
    players: s.ranking.map((r, i) => ({ playerId: `p${i}`, name: r.name, score: r.score, rank: r.rank })),
    highlights: s.highlights.map<Highlight>((h, i) => ({
      kind: h.kind, label: h.label, ...(h.questionId ? { questionId: h.questionId } : {}), roundKey: `h${i}`, targetId: `t${i}`, targetName: h.targetName,
      targetChoice: h.targetChoice, choiceText: h.choiceText, a: h.a, b: h.b,
      guessers: h.guessers, correctCount: h.correctCount,
    })),
  };
}

/** 헷갈리는 글자(0/O, 1/l/I)를 뺀 알파벳 */
export const RESULT_ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const RESULT_ID_LENGTH = 10;

/** 결과 id: 알파벳에서 10자 (crypto). 편향 없이 고르려고 쓸 수 있는 최대 배수 아래 값만 쓴다 */
export function generateResultId(rand: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const n = RESULT_ID_ALPHABET.length;
  const limit = 256 - (256 % n);
  let out = '';
  while (out.length < RESULT_ID_LENGTH) {
    for (const b of rand(RESULT_ID_LENGTH * 2)) {
      if (b < limit && out.length < RESULT_ID_LENGTH) out += RESULT_ID_ALPHABET[b % n];
    }
  }
  return out;
}

export const isValidResultId = (id: string): boolean => new RegExp(`^[${RESULT_ID_ALPHABET}]{${RESULT_ID_LENGTH}}$`).test(id);

/** 공유 문구: "니픽내픽 결과: 너 마음 제일 잘 아는 사람은 OO!" (공동 1등/없음 처리). 보는 사람의 현재 언어로 */
export interface ShareTextInput { appName: string; winner: { names: string[]; noWinner: boolean; coWinner: boolean } }
export function shareText(s: ShareTextInput): string {
  const { names, noWinner, coWinner } = s.winner;
  if (noWinner || names.length === 0) return t('share.resultNone', { app: s.appName });
  if (coWinner) return t('share.resultCo', { app: s.appName, names: names.join(', ') });
  return t('share.resultOne', { app: s.appName, name: names[0] });
}

import type { PackContext, Question, RemoteQ } from './types';
import { getLang, t, tIn, type Key, type Lang } from '../i18n';
import { ensureApi } from '../api';
import { ALL_PACKS, isFreePack, isPaidPack } from '../billing/catalog';

// 무료 팩(일상)은 저장소 루트의 data/questions/daily.json 을 앱 번들에 넣는다 (lazy 청크, 복사본 없음).
// 팩 id = 파일 이름 = 질문 id 의 접두사 (예: daily-001 → daily)
// 유료 팩은 번들에 없다: 서버(get_pack)에서 받는다.
const loaders = import.meta.glob<Question[]>('../../../data/questions/daily.json', { import: 'default' });

// 영어 덮어쓰기: data/questions/en/<팩>.json = [{ id, a, b, followWrong, followTarget }] (pack/level 은 한국어 원본에서).
// 파일이 없거나 읽기에 실패한 팩/질문은 한국어 원본 그대로 쓴다.
export type QuestionOverlay = Pick<Question, 'id' | 'a' | 'b' | 'followWrong' | 'followTarget'>;
const overlayLoaders = import.meta.glob<QuestionOverlay[]>('../../../data/questions/en/daily.json', { import: 'default' });

const fileId = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.json$/, '');

/** 팩 목록 (표시 순서). 데이터를 읽지 않고도 안다 — catalog 상수 */
export const PACK_IDS: string[] = [...ALL_PACKS];

/** 팩 라벨 (현재 언어 또는 지정 언어, 모르는 팩은 id 그대로) */
export const packLabel = (id: string, lang?: Lang): string => {
  if (!PACK_IDS.includes(id)) return id;
  const key = `pack.${id}` as Key;
  return lang ? tIn(lang, key) : t(key);
};

/** 수위 라벨 (1~3, 그 밖이면 빈 문자열) */
export const levelLabel = (level: number, lang?: Lang): string => {
  if (level !== 1 && level !== 2 && level !== 3) return '';
  const key = `level.${level}` as Key;
  return lang ? tIn(lang, key) : t(key);
};

/** 질문 id 에서 팩 id (마지막 '-' 앞부분) */
export const packOfId = (id: string): string => id.slice(0, Math.max(id.lastIndexOf('-'), 0)) || id;

// ---- 로더 + 동기 캐시 ----------------------------------------------------

interface PackEntry { list: Question[]; byId: Map<string, Question> }
/** 언어별 캐시 (키: `${lang}:${packId}`) */
const cache = new Map<string, PackEntry>();
/** 한국어 원본 (영어 합성의 바탕) */
const baseCache = new Map<string, Question[]>();
const inflight = new Map<string, Promise<Question[]>>();
const listeners = new Set<() => void>();

const ck = (lang: Lang, packId: string) => `${lang}:${packId}`;
const pathOf = (packId: string) => Object.keys(loaders).find((p) => fileId(p) === packId);
const overlayPathOf = (packId: string) => Object.keys(overlayLoaders).find((p) => fileId(p) === packId);

/** 한국어 원본 위에 번역을 덮는다. 번역이 없거나 비어 있는 필드/질문은 원본 그대로 (순수) */
export function mergeOverlay(base: readonly Question[], overlay: readonly Partial<QuestionOverlay>[] | null | undefined): Question[] {
  if (!overlay || !Array.isArray(overlay) || overlay.length === 0) return [...base];
  const byId = new Map<string, Partial<QuestionOverlay>>();
  for (const o of overlay) if (o && typeof o.id === 'string') byId.set(o.id, o);
  const pick = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v : fallback);
  return base.map((q) => {
    const o = byId.get(q.id);
    if (!o) return q;
    return { ...q, a: pick(o.a, q.a), b: pick(o.b, q.b), followWrong: pick(o.followWrong, q.followWrong), followTarget: pick(o.followTarget, q.followTarget) };
  });
}

const store = (lang: Lang, packId: string, list: Question[]) => {
  cache.set(ck(lang, packId), { list, byId: new Map(list.map((q) => [q.id, q])) });
  listeners.forEach((l) => l());
};

// ---- 유료 팩 (서버) ----------------------------------------------------------

let packContext: PackContext | null = null;
/** 유료 팩을 받을 때 서버에 보여줄 근거: 방 코드 (+ TV 는 display key). Join/Tv 가 마운트 때 설정하고 떠날 때 null */
export function setPackContext(ctx: PackContext | null): void {
  packContext = ctx && (ctx.code || ctx.key) ? { code: ctx.code, key: ctx.key } : null;
}
export const getPackContext = (): PackContext | null => packContext;

/** get_pack 결과 (한국어 + 영어 한 벌). 한 번 받으면 언어를 바꿔도 다시 받지 않는다 */
const remoteCache = new Map<string, RemoteQ[]>();
const remoteInflight = new Map<string, Promise<RemoteQ[]>>();

function fetchRemote(packId: string): Promise<RemoteQ[]> {
  const hit = remoteCache.get(packId);
  if (hit) return Promise.resolve(hit);
  const pending = remoteInflight.get(packId);
  if (pending) return pending;
  const p = (async () => {
    const api = await ensureApi();
    const rows = await api.getPack(packId, packContext ?? undefined); // 거절되면 ApiError('pack_locked') 로 reject (캐시하지 않는다)
    remoteCache.set(packId, rows);
    return rows;
  })().finally(() => { remoteInflight.delete(packId); });
  remoteInflight.set(packId, p);
  return p;
}

const clampLevel = (n: number): 1 | 2 | 3 => (n === 1 || n === 3 ? n : 2);

/** get_pack 행 → 한국어 질문 목록 + (영어면) 영어 덮어쓰기. 영어가 비었거나 없는 필드는 한국어 (순수) */
export function remoteToQuestions(packId: string, rows: readonly RemoteQ[], lang: Lang): Question[] {
  const base: Question[] = rows.map((r) => ({
    id: r.id, pack: packId, level: clampLevel(r.level),
    a: r.ko.a, b: r.ko.b, followWrong: r.ko.followWrong, followTarget: r.ko.followTarget,
  }));
  if (lang !== 'en') return base;
  const overlay = rows.filter((r) => r.en).map((r) => ({ id: r.id, ...r.en! }));
  return mergeOverlay(base, overlay);
}

/**
 * 팩을 읽는다 (기본: 현재 언어). 같은 팩을 동시에 여러 번 불러도 한 번만 받고, 이후에는 캐시. 모르는 팩이면 빈 배열.
 * 무료 팩은 번들 + en 덮어쓰기 파일 (없거나 실패하면 한국어). 유료 팩은 서버(get_pack)에서 ko/en 을 한 번에 받아 언어별로 합성한다:
 * 접근이 거절되면 ApiError('pack_locked') 로 reject.
 */
export function loadPack(packId: string, lang: Lang = getLang()): Promise<Question[]> {
  const hit = cache.get(ck(lang, packId));
  if (hit) return Promise.resolve(hit.list);
  const key = ck(lang, packId);
  const pending = inflight.get(key);
  if (pending) return pending;
  let p: Promise<Question[]>;
  if (isPaidPack(packId)) {
    p = fetchRemote(packId).then((rows) => {
      const list = remoteToQuestions(packId, rows, lang);
      store(lang, packId, list);
      return list;
    });
  } else {
    const path = isFreePack(packId) ? pathOf(packId) : undefined;
    if (!path) return Promise.resolve([]);
    p = (async () => {
      let base = baseCache.get(packId);
      if (!base) {
        base = await loaders[path]();
        baseCache.set(packId, base);
      }
      let list = base;
      if (lang === 'en') {
        const op = overlayPathOf(packId);
        if (op) {
          try { list = mergeOverlay(base, await overlayLoaders[op]()); } catch { list = base; }
        }
      }
      store(lang, packId, list);
      return list;
    })();
  }
  p = p.finally(() => { inflight.delete(key); });
  inflight.set(key, p);
  return p;
}

/** 이미 읽은 팩이면 바로, 아니면 null (렌더 중에 쓰는 용도). 현재 언어 기준 */
export const getPackSync = (packId: string, lang: Lang = getLang()): Question[] | null => cache.get(ck(lang, packId))?.list ?? null;

/** 읽은 팩에서만 찾는다 (아직 안 읽었으면 null). 현재 언어 기준 */
export const getQuestion = (id: string | null, lang: Lang = getLang()): Question | null =>
  id ? cache.get(ck(lang, packOfId(id)))?.byId.get(id) ?? null : null;

export async function getQuestionAsync(id: string | null, lang: Lang = getLang()): Promise<Question | null> {
  if (!id) return null;
  await loadPack(packOfId(id), lang);
  return getQuestion(id, lang);
}

/** 여러 팩을 한꺼번에 (질문 id 들의 팩 포함) */
export async function loadPacksFor(
  packIds: Iterable<string>,
  questionIds: Iterable<string | null | undefined> = [],
  lang: Lang = getLang(),
): Promise<void> {
  const ids = new Set(packIds);
  for (const q of questionIds) if (q) ids.add(packOfId(q));
  await Promise.all([...ids].map((id) => loadPack(id, lang)));
}

/** 팩이 새로 읽힐 때 알림 (React 훅용). 해제 함수를 돌려준다 */
export function subscribePacks(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** 테스트/도구용: 번들에 든 (무료) 팩의 전체 질문. 유료 팩은 서버에만 있다. 실행 중 화면에서는 쓰지 않는다 */
export async function loadAllQuestions(lang: Lang = getLang()): Promise<Question[]> {
  return (await Promise.all(PACK_IDS.filter(isFreePack).map((id) => loadPack(id, lang)))).flat();
}

/** 테스트용: 캐시 비우기 */
export function _resetPackCache(): void {
  cache.clear();
  baseCache.clear();
  inflight.clear();
  remoteCache.clear();
  remoteInflight.clear();
  packContext = null;
}

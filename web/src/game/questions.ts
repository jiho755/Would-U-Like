import type { Question } from './types';

// 저장소 루트의 data/questions/*.json 을 팩 단위 lazy 청크로 빌드한다 (복사본 없음).
// 팩 id = 파일 이름 = 질문 id 의 접두사 (예: daily-001 → daily)
const loaders = import.meta.glob<Question[]>('../../../data/questions/*.json', { import: 'default' });

const fileId = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.json$/, '');

export const PACK_LABELS: Record<string, string> = {
  daily: '일상',
  friends: '친구',
  work: '직장',
  family: '가족',
  church: '교회',
  couple: '연인',
};

/** 데이터를 읽지 않고도 팩 목록을 안다 (표시 순서는 PACK_LABELS 순) */
export const PACK_IDS: string[] = Object.keys(loaders)
  .map(fileId)
  .sort((a, b) => Object.keys(PACK_LABELS).indexOf(a) - Object.keys(PACK_LABELS).indexOf(b));

export const packLabel = (id: string) => PACK_LABELS[id] ?? id;

export const LEVEL_LABELS: Record<number, string> = { 1: '순한맛', 2: '중간맛', 3: '매운맛' };

/** 질문 id 에서 팩 id (마지막 '-' 앞부분) */
export const packOfId = (id: string): string => id.slice(0, Math.max(id.lastIndexOf('-'), 0)) || id;

// ---- 로더 + 동기 캐시 ----------------------------------------------------

interface PackEntry { list: Question[]; byId: Map<string, Question> }
const cache = new Map<string, PackEntry>();
const inflight = new Map<string, Promise<Question[]>>();
const listeners = new Set<() => void>();

const pathOf = (packId: string) => Object.keys(loaders).find((p) => fileId(p) === packId);

/** 팩을 읽는다. 같은 팩을 동시에 여러 번 불러도 한 번만 받고, 이후에는 캐시. 없는 팩이면 빈 배열 */
export function loadPack(packId: string): Promise<Question[]> {
  const hit = cache.get(packId);
  if (hit) return Promise.resolve(hit.list);
  const pending = inflight.get(packId);
  if (pending) return pending;
  const path = pathOf(packId);
  if (!path) return Promise.resolve([]);
  const p = loaders[path]()
    .then((list) => {
      cache.set(packId, { list, byId: new Map(list.map((q) => [q.id, q])) });
      listeners.forEach((l) => l());
      return list;
    })
    .finally(() => { inflight.delete(packId); });
  inflight.set(packId, p);
  return p;
}

/** 이미 읽은 팩이면 바로, 아니면 null (렌더 중에 쓰는 용도) */
export const getPackSync = (packId: string): Question[] | null => cache.get(packId)?.list ?? null;

/** 읽은 팩에서만 찾는다 (아직 안 읽었으면 null) */
export const getQuestion = (id: string | null): Question | null =>
  id ? cache.get(packOfId(id))?.byId.get(id) ?? null : null;

export async function getQuestionAsync(id: string | null): Promise<Question | null> {
  if (!id) return null;
  await loadPack(packOfId(id));
  return getQuestion(id);
}

/** 여러 팩을 한꺼번에 (질문 id 들의 팩 포함) */
export async function loadPacksFor(packIds: Iterable<string>, questionIds: Iterable<string | null | undefined> = []): Promise<void> {
  const ids = new Set(packIds);
  for (const q of questionIds) if (q) ids.add(packOfId(q));
  await Promise.all([...ids].map((id) => loadPack(id)));
}

/** 팩이 새로 읽힐 때 알림 (React 훅용). 해제 함수를 돌려준다 */
export function subscribePacks(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** 테스트/도구용: 전체 질문. 실행 중 화면에서는 쓰지 않는다 */
export async function loadAllQuestions(): Promise<Question[]> {
  return (await Promise.all(PACK_IDS.map(loadPack))).flat();
}

/** 테스트용: 캐시 비우기 */
export function _resetPackCache(): void {
  cache.clear();
  inflight.clear();
}

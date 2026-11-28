import type { Question } from './types';

// 저장소 루트의 data/questions/*.json 을 빌드 때 그대로 import (복사본 없음)
const modules = import.meta.glob<Question[]>('../../../data/questions/*.json', {
  eager: true,
  import: 'default',
});

export const ALL_QUESTIONS: Question[] = Object.values(modules).flat();

export const PACK_LABELS: Record<string, string> = {
  daily: '일상',
  friends: '친구',
  work: '직장',
  family: '가족',
  church: '교회',
  couple: '연인',
};

export const PACK_IDS: string[] = [...new Set(ALL_QUESTIONS.map((q) => q.pack))].sort(
  (a, b) => Object.keys(PACK_LABELS).indexOf(a) - Object.keys(PACK_LABELS).indexOf(b),
);

export const packLabel = (id: string) => PACK_LABELS[id] ?? id;

const byId = new Map(ALL_QUESTIONS.map((q) => [q.id, q]));
export const getQuestion = (id: string | null): Question | null => (id ? byId.get(id) ?? null : null);

export const LEVEL_LABELS: Record<number, string> = { 1: '순한맛', 2: '중간맛', 3: '매운맛' };

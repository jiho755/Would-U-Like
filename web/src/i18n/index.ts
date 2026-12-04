import { createElement, Fragment, useSyncExternalStore, type ReactNode } from 'react';
import { ko } from './ko';
import { en } from './en';

export type Lang = 'ko' | 'en';
export type Key = keyof typeof ko;
/** `foo_one`/`foo_other` 쌍으로 만든 복수형 키의 앞부분 (`foo`) */
export type PluralKey = Key extends infer K ? (K extends `${infer B}_other` ? B : never) : never;
export type Vars = Record<string, string | number>;

export const LANG_KEY = 'wul:lang';
export const LANGS: readonly Lang[] = ['ko', 'en'];
const DICTS: Record<Lang, Record<string, string>> = { ko, en };

const isLang = (v: unknown): v is Lang => v === 'ko' || v === 'en';

/** 브라우저 언어 목록에서 고른다: ko* 가 하나라도 있으면 ko, 아니면 en. 목록이 없으면 ko */
export function detectLang(nav?: { languages?: readonly string[]; language?: string } | null): Lang {
  if (!nav) return 'ko';
  const list = nav.languages && nav.languages.length > 0 ? nav.languages : nav.language ? [nav.language] : [];
  if (list.length === 0) return 'ko';
  return list.some((l) => /^ko\b/i.test(l)) ? 'ko' : 'en';
}

function readStored(): Lang | null {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(LANG_KEY) : null;
    return isLang(v) ? v : null;
  } catch { return null; }
}

/** 저장값 → 브라우저 언어 → ko. 브라우저(window)가 없는 환경(vitest node)은 항상 ko */
export function resolveInitialLang(): Lang {
  const stored = readStored();
  if (stored) return stored;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'ko';
  return detectLang(navigator);
}

let current: Lang | null = null;
const listeners = new Set<() => void>();

function applyDocument(l: Lang): void {
  if (typeof document === 'undefined' || !document.documentElement) return;
  try {
    document.documentElement.lang = l;
    document.title = DICTS[l]['brand.name'];
  } catch { /* 문서가 없거나 막힌 환경 */ }
}

export function getLang(): Lang {
  if (current === null) {
    current = resolveInitialLang();
    applyDocument(current);
  }
  return current;
}

export function setLang(l: Lang): void {
  if (!isLang(l)) return;
  try { localStorage.setItem(LANG_KEY, l); } catch { /* 저장 불가여도 이번 세션은 적용 */ }
  if (l === current) { applyDocument(l); return; }
  current = l;
  applyDocument(l);
  listeners.forEach((fn) => fn());
}

export function subscribeLang(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** 테스트용: 언어 상태를 처음처럼 되돌린다 (저장값은 호출 쪽에서 지운다) */
export function _resetLang(): void {
  current = null;
}

const fill = (s: string, vars?: Vars): string =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;

const lookup = (lang: Lang, key: Key): string => DICTS[lang][key] || ko[key];

/** 현재 언어의 문구. `{name}` 을 vars 로 치환한다 */
export function t(key: Key, vars?: Vars): string {
  return fill(lookup(getLang(), key), vars);
}

/** 특정 언어로 (스냅샷 재번역 등) */
export function tIn(lang: Lang, key: Key, vars?: Vars): string {
  return fill(lookup(lang, key), vars);
}

/** 영어 복수형 선택: n 이 1 이면 one, 아니면 other (한국어는 항상 other) */
export function plural<T>(n: number, one: T, other: T, lang: Lang = getLang()): T {
  return lang === 'en' && n === 1 ? one : other;
}

/** `base_one`/`base_other` 중 n 에 맞는 문구. `{n}` 이 자동으로 들어간다 */
export function tp(base: PluralKey, n: number, vars?: Vars): string {
  const key = plural(n, `${base}_one`, `${base}_other`) as Key;
  return fill(lookup(getLang(), key), { n, ...vars });
}

/** `{자리}` 에 문자열 대신 React 노드(굵은 글씨 등)를 끼워 넣는다 */
export function tNodes(key: Key, nodes: Record<string, ReactNode>, vars?: Vars): ReactNode {
  return splice(fill(lookup(getLang(), key), vars), nodes);
}

export function tpNodes(base: PluralKey, n: number, nodes: Record<string, ReactNode>, vars?: Vars): ReactNode {
  const key = plural(n, `${base}_one`, `${base}_other`) as Key;
  return splice(fill(lookup(getLang(), key), vars), nodes);
}

function splice(text: string, nodes: Record<string, ReactNode>): ReactNode {
  const parts = text.split(/(\{\w+\})/g);
  return createElement(
    Fragment,
    null,
    ...parts.map((p, i) => {
      const m = /^\{(\w+)\}$/.exec(p);
      return m && m[1] in nodes ? createElement(Fragment, { key: i }, nodes[m[1]]) : p;
    }),
  );
}

/** 언어가 바뀌면 다시 그리게 하는 훅 */
export function useLang(): Lang {
  return useSyncExternalStore(subscribeLang, getLang, () => 'ko' as Lang);
}

/** 컴포넌트에서: `const t = useT();` (언어가 바뀌면 다시 그려진다) */
export function useT(): typeof t {
  useLang();
  return t;
}

// 브라우저에서는 처음부터 <html lang>/<title> 을 맞춘다
if (typeof window !== 'undefined') getLang();

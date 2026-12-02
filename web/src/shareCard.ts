import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { APP_NAME, APP_TAGLINE } from './brand';
import type { Awards } from './game/awards';

export const CARD_W = 1080;
export const CARD_H = 1350;
const PAD = 72;
const FONT_FAMILY = '"Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", "Segoe UI", system-ui, sans-serif';

export type Measure = (text: string, size: number, weight: number) => number;

/** 한 줄로 줄이기: 넘치면 끝을 … 로 */
export function ellipsize(text: string, maxWidth: number, size: number, weight: number, measure: Measure): string {
  const chars = [...text];
  if (measure(text, size, weight) <= maxWidth) return text;
  while (chars.length > 0 && measure(chars.join('') + '…', size, weight) > maxWidth) chars.pop();
  return chars.join('').trimEnd() + '…';
}

/**
 * 글자 단위로 줄바꿈 (한글은 단어 중간에서도 끊어야 해서 공백 우선 + 넘치면 글자 단위).
 * maxLines 를 넘으면 마지막 줄 끝을 … 로 줄인다.
 */
export function wrapText(text: string, maxWidth: number, size: number, weight: number, measure: Measure, maxLines = Infinity): string[] {
  const lines: string[] = [];
  let cur = '';
  const words = text.split(/\s+/).filter(Boolean);
  const push = () => { lines.push(cur); cur = ''; };
  for (const word of words) {
    const joined = cur ? `${cur} ${word}` : word;
    if (measure(joined, size, weight) <= maxWidth) { cur = joined; continue; }
    if (cur) push();
    // 단어 하나가 한 줄보다 길면 글자 단위로
    if (measure(word, size, weight) <= maxWidth) { cur = word; continue; }
    for (const ch of word) {
      if (cur && measure(cur + ch, size, weight) > maxWidth) push();
      cur += ch;
    }
  }
  if (cur) push();
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  // 잘린 마지막 줄 뒤에 … 가 들어갈 자리를 만든다
  kept[maxLines - 1] = ellipsize(kept[maxLines - 1] + '…', maxWidth, size, weight, measure);
  if (!kept[maxLines - 1].endsWith('…')) kept[maxLines - 1] += '…';
  return kept;
}

export interface CardModel {
  appName: string;
  dateLabel: string;
  headline: string;
  winners: string;
  subline: string | null;
  rows: { rank: number; name: string; score: number }[];
  highlights: { label: string; choice: string; question: string }[];
  footer: string;
}

export const formatDate = (d: Date): string =>
  `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;

/** 결과 카드에 들어갈 내용 (순수) */
export function buildCardModel(awards: Awards, date: Date): CardModel {
  return {
    appName: APP_NAME,
    dateLabel: formatDate(date),
    headline: awards.headline,
    winners: awards.winnerNames.join(', '),
    subline: awards.subline,
    rows: awards.players.slice(0, 5).map((p) => ({ rank: p.rank, name: p.name, score: p.score })),
    highlights: awards.highlights.slice(0, 2).map((h) => ({
      label: h.label,
      choice: `${h.targetName}의 선택: ${h.targetChoice}. ${h.choiceText}`,
      question: `A. ${h.a}  vs  B. ${h.b}`,
    })),
    footer: APP_TAGLINE,
  };
}

export type DrawCmd =
  | { t: 'rect'; x: number; y: number; w: number; h: number; r: number; fill: string; edge?: string; stroke?: { color: string; width: number } }
  | { t: 'text'; text: string; x: number; y: number; size: number; weight: number; color: string; align: 'left' | 'center' | 'right' };

// 카드 테이블 테마 (앱 UI의 디자인 토큰과 같은 값)
const BG = '#232036';
const BG_LIGHT = '#2B2746';
const PANEL = '#2E2A47';
const PANEL_EDGE = '#18152B';
const INK = '#FFFFFF';
const MUTED = '#B9B3D9';
const GOLD = '#FFD54A';
const GOLD_EDGE = '#C99A00';
const CORAL = '#FF6B5B';
const PURPLE = '#7B61FF';
const ACCENT = GOLD;
const RANK_COLORS = [GOLD, '#C9CBD6', '#D08A4E'];

/** 그릴 것들의 위치를 계산한다 (순수: 글자 너비 재는 함수만 받는다). y 는 글자의 baseline */
export function layoutCard(model: CardModel, measure: Measure): DrawCmd[] {
  const cmds: DrawCmd[] = [];
  const inner = CARD_W - PAD * 2;
  const text = (t: string, x: number, y: number, size: number, weight: number, color: string, align: 'left' | 'center' | 'right' = 'left') =>
    cmds.push({ t: 'text', text: t, x, y, size, weight, color, align });
  const one = (t: string, w: number, size: number, weight: number) => ellipsize(t, w, size, weight, measure);

  // 머리
  // 앱 이름: 앞 두 글자는 산호색, 나머지는 보라색
  const nameHead = [...model.appName].slice(0, 2).join('');
  const nameTail = [...model.appName].slice(2).join('');
  text(nameHead, PAD, 100, 48, 800, CORAL);
  text(nameTail, PAD + measure(nameHead, 48, 800), 100, 48, 800, '#9D89FF');
  text(model.dateLabel, CARD_W - PAD, 100, 34, 500, MUTED, 'right');

  // 1등
  cmds.push({ t: 'rect', x: PAD, y: 150, w: inner, h: 380, r: 40, fill: PANEL, edge: GOLD_EDGE, stroke: { color: GOLD, width: 8 } });
  text(model.headline, CARD_W / 2, 222, 40, 700, MUTED, 'center');
  if (model.winners) {
    // 한 줄에 들어가는 가장 큰 글자 크기, 안 되면 작게 두 줄 (넘치면 …)
    let size = 60;
    let lines = wrapText(model.winners, inner - 60, 60, 800, measure, 2);
    for (const s of [112, 92, 74]) {
      if (measure(model.winners, s, 800) <= inner - 60) { size = s; lines = [model.winners]; break; }
    }
    const base = lines.length === 1 ? 350 : 305;
    lines.forEach((l, i) => text(l, CARD_W / 2, base + i * (size + 10), size, 800, INK, 'center'));
    const y = base + (lines.length - 1) * (size + 10) + 56;
    if (model.subline) text(model.subline, CARD_W / 2, y, 40, 700, ACCENT, 'center');
  } else {
    text('다음 판엔 서로 더 알아가요!', CARD_W / 2, 360, 52, 800, INK, 'center');
  }

  // 순위
  const rowTop = 570;
  const rowH = 78;
  model.rows.forEach((r, i) => {
    const y = rowTop + i * rowH + 54;
    cmds.push({ t: 'rect', x: PAD, y: rowTop + i * rowH + 4, w: inner, h: rowH - 14, r: 20, fill: PANEL, edge: PANEL_EDGE });
    text(`${r.rank}등`, PAD + 24, y, 38, 800, RANK_COLORS[r.rank - 1] ?? MUTED);
    const scoreText = `${r.score}점`;
    text(scoreText, CARD_W - PAD - 24, y, 38, 800, GOLD, 'right');
    const scoreW = measure(scoreText, 38, 800);
    const nameW = CARD_W - PAD - 24 - scoreW - 24 - (PAD + 140);
    const name = one(r.name, nameW, 40, 700);
    text(name, PAD + 140, y, 40, 700, INK);
  });

  // 명장면
  // 순위가 5줄보다 적으면 그만큼 위로 붙인다 (빈 칸 없이)
  const hlTop = rowTop + Math.max(model.rows.length, 1) * rowH + 30;
  model.highlights.forEach((h, i) => {
    const top = hlTop + i * 142;
    cmds.push({ t: 'rect', x: PAD, y: top, w: inner, h: 130, r: 28, fill: PANEL, edge: PANEL_EDGE });
    // 왼쪽에 A(산호)·B(보라) 색 띠
    cmds.push({ t: 'rect', x: PAD + 4, y: top + 22, w: 10, h: 40, r: 5, fill: CORAL });
    cmds.push({ t: 'rect', x: PAD + 4, y: top + 68, w: 10, h: 40, r: 5, fill: PURPLE });
    text(h.label, PAD + 32, top + 44, 32, 800, ACCENT);
    text(one(h.question, inner - 64, 26, 500), PAD + 32, top + 84, 26, 500, MUTED);
    text(one(h.choice, inner - 64, 28, 700), PAD + 32, top + 116, 28, 700, INK);
  });

  text(model.footer, CARD_W / 2, CARD_H - 40, 28, 600, MUTED, 'center');
  return cmds;
}

/** Canvas 2D 로 PNG 를 그린다 */
export async function renderCardPng(model: CardModel): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('이미지를 만들 수 없어요');
  const font = (size: number, weight: number) => `${weight} ${size}px ${FONT_FAMILY}`;
  const measure: Measure = (t, size, weight) => { ctx.font = font(size, weight); return ctx.measureText(t).width; };
  const bg = ctx.createRadialGradient(CARD_W / 2, CARD_H * 0.35, 80, CARD_W / 2, CARD_H * 0.35, CARD_H * 0.8);
  bg.addColorStop(0, BG_LIGHT);
  bg.addColorStop(1, BG);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  for (const c of layoutCard(model, measure)) {
    if (c.t === 'rect') {
      // roundRect 가 없는 옛 브라우저(Chrome 99 / Safari 16 이전)는 각진 사각형으로
      const path = (dy: number) => {
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') ctx.roundRect(c.x, c.y + dy, c.w, c.h, c.r);
        else ctx.rect(c.x, c.y + dy, c.w, c.h);
      };
      if (c.edge) { ctx.fillStyle = c.edge; path(6); ctx.fill(); } // 두꺼운 아래 가장자리
      ctx.fillStyle = c.fill;
      path(0);
      ctx.fill();
      if (c.stroke) { ctx.strokeStyle = c.stroke.color; ctx.lineWidth = c.stroke.width; path(0); ctx.stroke(); }
    } else {
      ctx.font = font(c.size, c.weight);
      ctx.fillStyle = c.color;
      ctx.textAlign = c.align;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(c.text, c.x, c.y);
    }
  }
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('이미지를 만들 수 없어요'))), 'image/png'),
  );
}

export type ShareImageResult = 'shared' | 'cancelled' | 'downloaded' | 'preview' | 'failed';

const isCancel = (e: unknown) =>
  e instanceof Error && (e.name === 'AbortError' || /cancel/i.test(e.message));

const blobToBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] ?? '');
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });

/**
 * 이미지 공유. 절대 던지지 않는다.
 * - 앱: Filesystem(캐시)에 쓰고 Share.share({files}). 플러그인이 없는 예전 APK면 'preview' (화면에 이미지를 띄워 길게 눌러 저장)
 * - 웹: navigator.share({files}), 안 되면 PNG 내려받기 ('downloaded')
 * 'cancelled' 는 공유창을 그냥 닫은 경우 (오류 아님)
 */
export async function shareImage(blob: Blob, opts: { fileName: string; title: string; text: string }): Promise<ShareImageResult> {
  try {
    if (Capacitor.isNativePlatform()) {
      if (!Capacitor.isPluginAvailable('Filesystem') || !Capacitor.isPluginAvailable('Share')) return 'preview';
      try {
        const data = await blobToBase64(blob);
        const { uri } = await Filesystem.writeFile({ path: opts.fileName, data, directory: Directory.Cache });
        await Share.share({ title: opts.title, text: opts.text, files: [uri], dialogTitle: '결과 카드 공유' });
        return 'shared';
      } catch (e) {
        return isCancel(e) ? 'cancelled' : 'preview';
      }
    }
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    const file = new File([blob], opts.fileName, { type: 'image/png' });
    if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: opts.title, text: opts.text });
        return 'shared';
      } catch (e) {
        if (isCancel(e)) return 'cancelled';
        // 공유 실패 → 내려받기로
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = opts.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return 'downloaded';
  } catch {
    return 'failed';
  }
}

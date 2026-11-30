import { describe, expect, it } from 'vitest';
import { CARD_H, CARD_W, buildCardModel, ellipsize, formatDate, layoutCard, wrapText, type Measure } from './shareCard';
import type { Awards } from './game/awards';

/** 한글/전각은 2, 나머지는 1 단위 너비 (size 와 곱한다) */
const measure: Measure = (t, size) => [...t].reduce((w, c) => w + (c.charCodeAt(0) > 0x2000 ? 1 : 0.55) * size, 0);

describe('wrapText / ellipsize', () => {
  it('짧으면 한 줄', () => {
    expect(wrapText('안녕', 500, 40, 700, measure)).toEqual(['안녕']);
  });
  it('공백이 없는 긴 한글도 글자 단위로 줄바꿈', () => {
    const lines = wrapText('가나다라마바사아자차카타파하', 200, 40, 700, measure); // 한 줄 5글자
    expect(lines.length).toBe(3);
    expect(lines.join('')).toBe('가나다라마바사아자차카타파하');
    for (const l of lines) expect(measure(l, 40, 700)).toBeLessThanOrEqual(200);
  });
  it('maxLines 를 넘으면 마지막 줄을 … 로', () => {
    const lines = wrapText('가나다라마바사아자차카타파하', 200, 40, 700, measure, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1].endsWith('…')).toBe(true);
    for (const l of lines) expect(measure(l, 40, 700)).toBeLessThanOrEqual(200);
  });
  it('ellipsize: 넘칠 때만 줄인다', () => {
    expect(ellipsize('가나', 500, 40, 700, measure)).toBe('가나');
    const e = ellipsize('가나다라마바사아자', 200, 40, 700, measure);
    expect(e.endsWith('…')).toBe(true);
    expect(measure(e, 40, 700)).toBeLessThanOrEqual(200);
  });
});

const awards: Awards = {
  winnerIds: ['a', 'b'], winnerNames: ['가나다라마바사아자차', '카타파하'], isTie: true, headline: '너 마음 제일 잘 아는 사람', subline: '공동 1등',
  players: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) => ({ playerId: id, name: `열글자이름이에요요요`.slice(0, 10), score: 7 - i, rank: i + 1, title: '마음의 벽 (다음엔 뚫자!)', reason: '' })),
  highlights: [1, 2, 3].map((n) => ({
    kind: 'fooled' as const, label: '모두를 속인 순간', roundKey: `${n}-0`, targetId: 'a', targetName: '가나', targetChoice: 'A' as const,
    choiceText: '아주아주아주아주아주아주아주아주아주아주아주 긴 선택지 문장입니다 정말로', a: '가'.repeat(40), b: '나'.repeat(40), guessers: 3, correctCount: 0,
  })),
};

describe('buildCardModel / layoutCard', () => {
  it('상위 5명, 명장면 2개까지', () => {
    const m = buildCardModel(awards, new Date(2026, 10, 30));
    expect(m.rows).toHaveLength(5);
    expect(m.highlights).toHaveLength(2);
    expect(m.dateLabel).toBe('2026.11.30');
    expect(m.appName).toBe('우쥬라익');
    expect(m.footer).toBe('너 마음 맞히기 밸런스게임');
  });
  it('formatDate', () => expect(formatDate(new Date(2026, 0, 5))).toBe('2026.01.05'));
  it('모든 글자가 카드 안에 들어온다 (긴 이름/제목/질문 포함)', () => {
    const cmds = layoutCard(buildCardModel(awards, new Date()), measure);
    for (const c of cmds) {
      if (c.t === 'rect') {
        expect(c.x + c.w).toBeLessThanOrEqual(CARD_W);
        expect(c.y + c.h).toBeLessThanOrEqual(CARD_H);
      } else {
        expect(c.y).toBeLessThanOrEqual(CARD_H);
        const w = measure(c.text, c.size, c.weight);
        const left = c.align === 'left' ? c.x : c.align === 'center' ? c.x - w / 2 : c.x - w;
        expect(left).toBeGreaterThanOrEqual(0);
        expect(left + w).toBeLessThanOrEqual(CARD_W);
      }
    }
  });
  it('1등이 없어도 (모두 0점) 그려진다', () => {
    const m = buildCardModel({ ...awards, winnerIds: [], winnerNames: [], isTie: false, subline: null, headline: '아직은 서로 몰랐던 우리', highlights: [] }, new Date());
    expect(layoutCard(m, measure).length).toBeGreaterThan(5);
  });
});

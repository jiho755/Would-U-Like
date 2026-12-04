import { describe, expect, it } from 'vitest';
import {
  ALL_PACKS, BUNDLE_PRODUCT, FALLBACK_PRICES, FREE_PACKS, PAID_PACKS, PLAY_URL, PRODUCT_IDS, isPaidPack, ownsAllPaid, packsOf, productOf,
} from './catalog';

describe('catalog', () => {
  it('팩 목록과 순서', () => {
    expect(FREE_PACKS).toEqual(['daily']);
    expect(PAID_PACKS).toEqual(['friends', 'work', 'family', 'church', 'couple']);
    expect(ALL_PACKS).toEqual(['daily', 'friends', 'work', 'family', 'church', 'couple']);
  });
  it('팩 ↔ 상품 매핑', () => {
    expect(productOf('friends')).toBe('pack_friends');
    expect(productOf('daily')).toBeNull();
    expect(productOf('nope')).toBeNull();
    expect(packsOf('pack_church')).toEqual(['church']);
    expect(packsOf(BUNDLE_PRODUCT)).toEqual([...PAID_PACKS]);
    expect(packsOf('pack_daily')).toEqual([]);
    expect(packsOf('whatever')).toEqual([]);
    for (const p of PAID_PACKS) expect(packsOf(productOf(p)!)).toEqual([p]);
  });
  it('상품 id 목록은 6개, 모두 대체 가격이 있다', () => {
    expect(PRODUCT_IDS).toHaveLength(6);
    for (const id of PRODUCT_IDS) expect(FALLBACK_PRICES[id]).toBeTruthy();
    expect(FALLBACK_PRICES.pack_friends).toBe('₩1,000');
    expect(FALLBACK_PRICES.pack_all).toBe('₩3,900');
  });
  it('유료 판별/전부 보유', () => {
    expect(isPaidPack('work')).toBe(true);
    expect(isPaidPack('daily')).toBe(false);
    expect(ownsAllPaid(PAID_PACKS)).toBe(true);
    expect(ownsAllPaid(['friends'])).toBe(false);
  });
  it('Play 스토어 주소', () => {
    expect(PLAY_URL).toBe('https://play.google.com/store/apps/details?id=com.zihozium.nipicknaepick');
  });
});

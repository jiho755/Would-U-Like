/** 팩/상품 목록과 매핑 (순수). 설계: docs/billing-design.md §5 */

/** 앱 번들에 들어 있는 무료 팩 */
export const FREE_PACKS: readonly string[] = ['daily'];
/** 유료 팩 (Play 상품 pack_<id>) */
export const PAID_PACKS: readonly string[] = ['friends', 'work', 'family', 'church', 'couple'];
/** 표시 순서 */
export const ALL_PACKS: readonly string[] = [...FREE_PACKS, ...PAID_PACKS];

/** 5팩 묶음 상품 */
export const BUNDLE_PRODUCT = 'pack_all';
export const PRODUCT_IDS: readonly string[] = [...PAID_PACKS.map((p) => `pack_${p}`), BUNDLE_PRODUCT];

export const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.zihozium.nipicknaepick';

/** Play 에서 가격을 못 받았을 때 보여줄 가격 */
export const FALLBACK_PRICES: Record<string, string> = {
  pack_friends: '₩1,000',
  pack_work: '₩1,000',
  pack_family: '₩1,000',
  pack_church: '₩1,000',
  pack_couple: '₩1,000',
  [BUNDLE_PRODUCT]: '₩3,900',
};

export const isPaidPack = (pack: string): boolean => PAID_PACKS.includes(pack);
export const isFreePack = (pack: string): boolean => FREE_PACKS.includes(pack);

/** 팩 → Play 상품 id (무료/모르는 팩이면 null) */
export function productOf(pack: string): string | null {
  return isPaidPack(pack) ? `pack_${pack}` : null;
}

/** Play 상품 id → 그 상품이 여는 팩들 (모르는 상품이면 빈 배열) */
export function packsOf(product: string): string[] {
  if (product === BUNDLE_PRODUCT) return [...PAID_PACKS];
  const m = /^pack_(.+)$/.exec(product);
  return m && isPaidPack(m[1]) ? [m[1]] : [];
}

/** 유료 팩을 전부 가졌는가 */
export const ownsAllPaid = (owned: Iterable<string>): boolean => {
  const set = new Set(owned);
  return PAID_PACKS.every((p) => set.has(p));
};

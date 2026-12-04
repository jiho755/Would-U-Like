// verify-purchase 의 순수 로직 (Deno/Node 모두에서 import 가능, 외부 의존성 없음)

export const PAID_PACKS = ['friends', 'work', 'family', 'church', 'couple'] as const;
export const PRODUCT_IDS = [...PAID_PACKS.map((p) => `pack_${p}`), 'pack_all'] as const;

export function isProductId(id: unknown): id is string {
  return typeof id === 'string' && (PRODUCT_IDS as readonly string[]).includes(id);
}

/** 상품 ID 목록 → 보유 팩 (SQL private.owned_packs 와 같은 규칙: pack_all 이면 전부). 결과는 PAID_PACKS 순서. */
export function packsFromProducts(productIds: readonly string[]): string[] {
  if (productIds.includes('pack_all')) return [...PAID_PACKS];
  return PAID_PACKS.filter((p) => productIds.includes(`pack_${p}`));
}

export type PurchaseVerdict =
  | { kind: 'ok'; test: boolean; needsAck: boolean; orderId: string | null; purchaseTime: string | null }
  | { kind: 'pending' }
  | { kind: 'invalid' };

/** Play products.get 응답 해석. purchaseState 0=완료 1=취소 2=대기, purchaseType 0=테스트. */
export function interpretPurchase(p: Record<string, unknown>): PurchaseVerdict {
  const state = Number(p.purchaseState);
  if (state === 2) return { kind: 'pending' };
  if (state !== 0) return { kind: 'invalid' };
  const ms = Number(p.purchaseTimeMillis);
  return {
    kind: 'ok',
    test: p.purchaseType !== undefined && Number(p.purchaseType) === 0,
    needsAck: Number(p.acknowledgementState) === 0,
    orderId: typeof p.orderId === 'string' ? p.orderId : null,
    purchaseTime: Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null,
  };
}

import { Capacitor, registerPlugin } from '@capacitor/core';
import { ensureApi, ApiError } from '../api';
import type { GameApi } from '../api';
import { PRODUCT_IDS, FALLBACK_PRICES, packsOf } from './catalog';
import { refreshOwnedPacks } from './useOwnedPacks';

/** Play 결제 로컬 플러그인 (android/.../PlayBillingPlugin.java) */
export interface BillingProduct { id: string; title: string; price: string; priceMicros: number; currency: string; fullPrice?: string; fullPriceMicros?: number; offerToken?: string }
export type PurchaseStatus = 'purchased' | 'pending' | 'cancelled' | 'error';
export interface PurchaseResult { status: PurchaseStatus; purchaseToken?: string; orderId?: string; message?: string }
export interface BillingPurchase { productId: string; purchaseToken: string; state: 'purchased' | 'pending' | 'unspecified'; acknowledged: boolean }

interface PlayBillingPlugin {
  getProducts(opts: { ids: string[] }): Promise<{ products: BillingProduct[] }>;
  purchase(opts: { productId: string }): Promise<PurchaseResult>;
  getPurchases(): Promise<{ purchases: BillingPurchase[] }>;
}
const PlayBilling = registerPlugin<PlayBillingPlugin>('PlayBilling');

/**
 * 결제 수단. native = 앱(Play), mock = 테스트(?mock=1&mockBilling=1), none = 웹 (구매 불가).
 */
export interface Billing {
  readonly kind: 'native' | 'mock' | 'none';
  getProducts(ids: readonly string[]): Promise<BillingProduct[]>;
  purchase(productId: string): Promise<PurchaseResult>;
  getPurchases(): Promise<BillingPurchase[]>;
}

const noBilling: Billing = {
  kind: 'none',
  getProducts: async () => [],
  purchase: async () => ({ status: 'error', message: 'unavailable' }),
  getPurchases: async () => [],
};

const nativeBilling: Billing = {
  kind: 'native',
  getProducts: async (ids) => (await PlayBilling.getProducts({ ids: [...ids] })).products ?? [],
  purchase: async (productId) => {
    try { return await PlayBilling.purchase({ productId }); } catch (e) { return { status: 'error', message: e instanceof Error ? e.message : String(e) }; }
  },
  getPurchases: async () => (await PlayBilling.getPurchases()).purchases ?? [],
};

const MOCK_FULL_PRICE = '₩5,000';
const MOCK_PURCHASES_KEY = 'wul:mock:billing:purchases';

/**
 * 가짜 결제: 결제 창 없이 바로 성공한다 (토큰은 'mock-…', MockApi.verifyPurchase 가 구매로 받아 준다).
 * 구매 목록은 탭(sessionStorage)마다 따로 — MockApi 의 사용자도 탭마다 달라서 "내 계정의 구매"가 된다.
 * 주소의 mockBillingMode 로 동작을 바꾼다: pending(승인 대기) / cancel(취소) / unconfigured(서버 설정 전) / error.
 */
export function createMockBilling(search: string = typeof window === 'undefined' ? '' : window.location.search): Billing {
  const qs = new URLSearchParams(search);
  const mode = qs.get('mockBillingMode') ?? '';
  const discount = qs.get('mockDiscount') === '1'; // pack_all 에 정가(₩5,000)가 붙은 할인 상품
  const read = (): BillingPurchase[] => {
    try { return JSON.parse(sessionStorage.getItem(MOCK_PURCHASES_KEY) ?? '[]') as BillingPurchase[]; } catch { return []; }
  };
  return {
    kind: 'mock',
    getProducts: async (ids) =>
      ids.map((id): BillingProduct => ({
        id, title: id, price: FALLBACK_PRICES[id] ?? '', priceMicros: 0, currency: 'KRW',
        ...(discount && id === 'pack_all' ? { fullPrice: MOCK_FULL_PRICE, fullPriceMicros: 5_000_000 } : {}),
      })),
    purchase: async (productId) => {
      if (mode === 'cancel') return { status: 'cancelled' };
      if (mode === 'error') return { status: 'error', message: 'mock error' };
      const own = read().find((p) => p.productId === productId && p.state === 'purchased');
      if (own) return { status: 'purchased', purchaseToken: own.purchaseToken }; // ITEM_ALREADY_OWNED 와 같다
      const prefix = mode === 'pending' ? 'mock-pending-' : mode === 'unconfigured' ? 'mock-unconfigured-' : 'mock-';
      const token = `${prefix}${productId}-${Math.random().toString(36).slice(2, 10)}`;
      if (mode === 'pending') return { status: 'pending', purchaseToken: token };
      sessionStorage.setItem(MOCK_PURCHASES_KEY, JSON.stringify([...read(), { productId, purchaseToken: token, state: 'purchased', acknowledged: true }]));
      return { status: 'purchased', purchaseToken: token };
    },
    getPurchases: async () => read(),
  };
}

let instance: Billing | null = null;

/** 환경에 맞는 결제 수단 (한 번 정하면 그대로) */
export function getBilling(): Billing {
  if (instance) return instance;
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('PlayBilling')) instance = nativeBilling;
  else if (params.has('mock') && params.has('mockBilling')) instance = createMockBilling();
  else instance = noBilling;
  return instance;
}

/** 테스트용 */
export function _setBilling(b: Billing | null): void {
  instance = b;
  priceCache = null;
  restoreStarted = false;
}

// ---- 가격 ------------------------------------------------------------------

export interface PriceInfo { prices: Record<string, string>; fullPrices: Record<string, string> }

let priceCache: Promise<PriceInfo> | null = null;

/** 상품 id → 표시 가격 + (할인 중이면) 정가. Play 에서 못 받으면 대체 가격 */
export function loadPriceInfo(): Promise<PriceInfo> {
  priceCache ??= (async () => {
    const prices = { ...FALLBACK_PRICES };
    const fullPrices: Record<string, string> = {};
    try {
      for (const p of await getBilling().getProducts(PRODUCT_IDS)) {
        if (!p.price) continue;
        prices[p.id] = p.price;
        if (p.fullPrice && p.fullPrice !== p.price) fullPrices[p.id] = p.fullPrice;
      }
    } catch { /* 대체 가격 */ }
    return { prices, fullPrices };
  })();
  return priceCache;
}

/** 상품 id → 표시 가격 */
export async function loadPrices(): Promise<Record<string, string>> {
  return (await loadPriceInfo()).prices;
}

// ---- 구매 흐름 ---------------------------------------------------------------

export type BuyOutcome =
  | { status: 'ok'; packs: string[] }
  | { status: 'pending' }
  | { status: 'cancelled' }
  | { status: 'error'; code: 'not_configured' | 'not_purchased' | 'unavailable' | 'failed'; message?: string };

const verifyError = (e: unknown): BuyOutcome => {
  const code = e instanceof ApiError ? e.code : '';
  if (code === 'not_configured') return { status: 'error', code: 'not_configured' };
  if (code === 'not_purchased') return { status: 'error', code: 'not_purchased' };
  return { status: 'error', code: 'failed', message: e instanceof Error ? e.message : String(e) };
};

/** 결제 → 서버 확인 → 보유 팩 갱신. onStage: 화면 문구용 단계 알림 */
export async function buyProduct(productId: string, onStage?: (s: 'paying' | 'verifying') => void, api?: GameApi): Promise<BuyOutcome> {
  const billing = getBilling();
  if (billing.kind === 'none') return { status: 'error', code: 'unavailable' };
  onStage?.('paying');
  const r = await billing.purchase(productId);
  if (r.status === 'cancelled') return { status: 'cancelled' };
  if (r.status === 'pending') return { status: 'pending' };
  if (r.status !== 'purchased' || !r.purchaseToken) return { status: 'error', code: 'failed', message: r.message };
  onStage?.('verifying');
  try {
    const v = await (api ?? (await ensureApi())).verifyPurchase(productId, r.purchaseToken);
    if (v.status === 'pending') return { status: 'pending' };
    await refreshOwnedPacks();
    return { status: 'ok', packs: v.packs };
  } catch (e) {
    return verifyError(e);
  }
}

export interface RestoreOutcome { status: 'ok' | 'none' | 'error'; packs: string[]; pending: number; code?: 'not_configured' }

/**
 * Play 의 보유 구매를 서버에 다시 확인시켜 현재 계정에 연결한다. 구매 복원 버튼과 앱 시작 복원이 같이 쓴다.
 * skipOwned: 이미 내 계정이 가진 상품은 건너뛴다 (시작 복원: 서버 호출을 줄인다).
 */
export async function restorePurchases(opts: { skipOwned?: boolean; api?: GameApi } = {}): Promise<RestoreOutcome> {
  const billing = getBilling();
  if (billing.kind === 'none') return { status: 'none', packs: [], pending: 0 };
  try {
    const api = opts.api ?? (await ensureApi());
    const list = (await billing.getPurchases()).filter((p) => packsOf(p.productId).length > 0);
    if (list.length === 0) return { status: 'none', packs: [], pending: 0 };
    let have = new Set<string>();
    if (opts.skipOwned) { try { have = new Set(await api.myPacks()); } catch { /* 모르면 다 확인 */ } }
    let packs: string[] = [];
    let pending = 0;
    let verified = 0;
    for (const p of list) {
      if (p.state === 'pending') { pending++; continue; }
      if (p.state !== 'purchased') continue;
      if (opts.skipOwned && packsOf(p.productId).every((id) => have.has(id))) continue;
      try {
        const v = await api.verifyPurchase(p.productId, p.purchaseToken);
        if (v.status === 'ok') { packs = v.packs; verified++; } else pending++;
      } catch (e) {
        if (!opts.skipOwned && e instanceof ApiError && e.code === 'not_configured') return { status: 'error', packs, pending, code: 'not_configured' };
        /* 그 구매는 건너뛴다 */
      }
    }
    if (verified > 0) await refreshOwnedPacks();
    return { status: verified > 0 || pending > 0 ? 'ok' : 'none', packs, pending };
  } catch {
    return { status: 'error', packs: [], pending: 0 };
  }
}

let restoreStarted = false;

/** 네이티브 앱 시작 때 한 번 조용히 복원한다 (재설치/새 익명 계정에서 산 팩을 되찾는다). 웹/mock 에서는 아무것도 안 한다 */
export async function startupRestore(): Promise<void> {
  if (restoreStarted) return;
  restoreStarted = true;
  if (getBilling().kind !== 'native') return;
  await restorePurchases({ skipOwned: true });
}

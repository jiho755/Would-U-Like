import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockApi } from '../api/mockApi';
import { ApiError } from '../api/GameApi';

class MemStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

/** 지금 이 "탭"의 MockApi (ensureApi 가 돌려준다) */
let api: MockApi;
vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api/GameApi')>('../api/GameApi');
  return { ensureApi: async () => api, ApiError: actual.ApiError };
});

async function newApi(uid: string) {
  const { MockApi: M } = await import('../api/mockApi');
  const a = new M();
  a.getUserId = async () => uid;
  return a;
}

const local = new MemStorage();
let session = new MemStorage();
beforeEach(async () => {
  local.clear();
  session = new MemStorage();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  api = await newApi('host-1');
  const b = await import('./billing');
  b._setBilling(null);
  const o = await import('./useOwnedPacks');
  o._resetOwnedPacks();
});

const mockBilling = async (search = '?mock=1&mockBilling=1') => {
  const b = await import('./billing');
  const m = b.createMockBilling(search);
  b._setBilling(m);
  return { b, m };
};

describe('getBilling', () => {
  it('웹(mock 아님)이면 none: 구매 불가', async () => {
    const { getBilling } = await import('./billing');
    expect(getBilling().kind).toBe('none');
    expect(await getBilling().getPurchases()).toEqual([]);
  });
});

describe('mock billing', () => {
  it('구매는 바로 성공하고 토큰을 남긴다 (같은 상품을 또 사면 같은 토큰: 이미 보유)', async () => {
    const { m } = await mockBilling();
    const r = await m.purchase('pack_friends');
    expect(r.status).toBe('purchased');
    expect(r.purchaseToken).toMatch(/^mock-pack_friends-/);
    expect(await m.getPurchases()).toEqual([{ productId: 'pack_friends', purchaseToken: r.purchaseToken, state: 'purchased', acknowledged: true }]);
    expect((await m.purchase('pack_friends')).purchaseToken).toBe(r.purchaseToken);
  });
  it('mockBillingMode: cancel / pending / error', async () => {
    const { createMockBilling } = await import('./billing');
    expect((await createMockBilling('?mockBillingMode=cancel').purchase('pack_work')).status).toBe('cancelled');
    expect((await createMockBilling('?mockBillingMode=error').purchase('pack_work')).status).toBe('error');
    expect((await createMockBilling('?mockBillingMode=pending').purchase('pack_work')).status).toBe('pending');
  });
  it('상품 목록은 대체 가격으로', async () => {
    const { m } = await mockBilling();
    const p = await m.getProducts(['pack_all']);
    expect(p[0]).toMatchObject({ id: 'pack_all', price: '₩3,900', currency: 'KRW' });
  });
});

describe('mock billing 할인', () => {
  it('mockDiscount=1 이면 pack_all 에만 정가가 붙고, 가격 캐시로 이어진다', async () => {
    const b = await import('./billing');
    const m = b.createMockBilling('?mockDiscount=1');
    const p = await m.getProducts(['pack_all', 'pack_friends']);
    expect(p[0]).toMatchObject({ id: 'pack_all', price: '₩3,900', fullPrice: '₩5,000' });
    expect(p[1].fullPrice).toBeUndefined();
    expect((await b.createMockBilling('').getProducts(['pack_all']))[0].fullPrice).toBeUndefined();
    b._setBilling(m);
    const info = await b.loadPriceInfo();
    expect(info.prices.pack_all).toBe('₩3,900');
    expect(info.fullPrices).toEqual({ pack_all: '₩5,000' });
  });
});

describe('buyProduct (결제 → 서버 확인 → 보유 팩)', () => {
  it('단일 팩: 구매 전에는 유료 팩 방을 못 만들고, 구매하면 열린다', async () => {
    const { b } = await mockBilling();
    await expect(api.createRoom({ pack_id: 'friends', per_target: 3, level: 2 })).rejects.toMatchObject({ code: 'pack_locked' });
    const stages: string[] = [];
    const o = await b.buyProduct('pack_friends', (s) => stages.push(s));
    expect(o).toEqual({ status: 'ok', packs: ['friends'] });
    expect(stages).toEqual(['paying', 'verifying']);
    expect(await api.myPacks()).toEqual(['friends']);
    const { getOwnedPacks } = await import('./useOwnedPacks');
    expect(getOwnedPacks()).toEqual(['friends']); // 구매 뒤 보유 팩 캐시가 갱신된다
    const r = await api.createRoom({ pack_id: 'friends', per_target: 3, level: 2 });
    expect(r.unlocked_packs).toEqual(['friends']);
  });
  it('묶음: 5팩 전부', async () => {
    const { b } = await mockBilling();
    const o = await b.buyProduct('pack_all');
    expect(o).toEqual({ status: 'ok', packs: ['friends', 'work', 'family', 'church', 'couple'] });
  });
  it('취소/대기/서버 설정 전/결제 오류', async () => {
    const { b } = await mockBilling('?mockBillingMode=cancel');
    expect(await b.buyProduct('pack_work')).toEqual({ status: 'cancelled' });
    await mockBilling('?mockBillingMode=pending');
    expect(await b.buyProduct('pack_work')).toEqual({ status: 'pending' });
    await mockBilling('?mockBillingMode=unconfigured');
    expect(await b.buyProduct('pack_work')).toEqual({ status: 'error', code: 'not_configured' });
    await mockBilling('?mockBillingMode=error');
    expect(await b.buyProduct('pack_work')).toMatchObject({ status: 'error', code: 'failed', message: 'mock error' });
    expect(await api.myPacks()).toEqual([]);
  });
  it('서버가 대기(pending)라고 하면 pending, 구매로 확인 못 하면 not_purchased', async () => {
    const { b } = await mockBilling();
    vi.spyOn(api, 'verifyPurchase').mockResolvedValueOnce({ status: 'pending' });
    expect(await b.buyProduct('pack_work')).toEqual({ status: 'pending' });
    expect(await b.buyProduct('pack_church', undefined, { ...api, verifyPurchase: async () => { throw new ApiError('not_purchased', 'x'); } } as unknown as MockApi))
      .toEqual({ status: 'error', code: 'not_purchased' });
  });
  it('웹(none)에서는 구매할 수 없다', async () => {
    const { b } = await import('./billing').then((x) => ({ b: x }));
    b._setBilling(null);
    expect(await b.buyProduct('pack_work')).toEqual({ status: 'error', code: 'unavailable' });
  });
});

describe('restorePurchases / startupRestore', () => {
  it('다른(새) 익명 계정으로 바뀐 뒤 복원하면 같은 구매가 현재 계정에 연결된다', async () => {
    const { b } = await mockBilling();
    await b.buyProduct('pack_work');
    expect(await api.myPacks()).toEqual(['work']);
    // 재설치: 같은 Play 계정(구매 목록 유지), 새 익명 계정
    api = await newApi('host-2');
    expect(await api.myPacks()).toEqual([]);
    const r = await b.restorePurchases();
    expect(r).toMatchObject({ status: 'ok', packs: ['work'], pending: 0 });
    expect(await api.myPacks()).toEqual(['work']);
  });
  it('복원할 구매가 없으면 none', async () => {
    const { b } = await mockBilling();
    expect(await b.restorePurchases()).toMatchObject({ status: 'none', packs: [] });
  });
  it('이미 가진 상품은 시작 복원에서 서버에 다시 묻지 않는다', async () => {
    const { b } = await mockBilling();
    await b.buyProduct('pack_work');
    const spy = vi.spyOn(api, 'verifyPurchase');
    await b.restorePurchases({ skipOwned: true });
    expect(spy).not.toHaveBeenCalled();
    await b.restorePurchases();
    expect(spy).toHaveBeenCalledTimes(1);
  });
  it('startupRestore: 네이티브에서만, 한 번만 복원한다 (대기 중인 구매는 건너뜀)', async () => {
    const b = await import('./billing');
    const calls: string[] = [];
    b._setBilling({
      kind: 'native',
      getProducts: async () => [],
      purchase: async () => ({ status: 'error' }),
      getPurchases: async () => [
        { productId: 'pack_church', purchaseToken: 'mock-t1', state: 'purchased', acknowledged: false },
        { productId: 'pack_couple', purchaseToken: 'mock-t2', state: 'pending', acknowledged: false },
        { productId: 'other', purchaseToken: 'mock-t3', state: 'purchased', acknowledged: false },
      ],
    });
    vi.spyOn(api, 'verifyPurchase').mockImplementation(async (id) => { calls.push(id); return { status: 'ok', packs: ['church'] }; });
    await b.startupRestore();
    await b.startupRestore();
    expect(calls).toEqual(['pack_church']);
  });
  it('startupRestore: mock/웹에서는 아무것도 안 한다', async () => {
    const { b } = await mockBilling();
    await b.buyProduct('pack_work');
    api = await newApi('host-2');
    await b.startupRestore();
    expect(await api.myPacks()).toEqual([]);
  });
});

describe('useOwnedPacks 저장소', () => {
  it('refreshOwnedPacks 는 서버 값으로 바꾸고, 겹쳐 불러도 마지막 값이 남는다', async () => {
    const o = await import('./useOwnedPacks');
    expect(o.getOwnedPacks()).toEqual([]);
    const { b } = await mockBilling();
    const first = o.refreshOwnedPacks();
    await b.buyProduct('pack_family');
    await first;
    await o.refreshOwnedPacks();
    expect(o.getOwnedPacks()).toEqual(['family']);
  });
  it('서버 오류면 이전 값을 유지한다', async () => {
    const o = await import('./useOwnedPacks');
    const { b } = await mockBilling();
    await b.buyProduct('pack_family');
    vi.spyOn(api, 'myPacks').mockRejectedValueOnce(new Error('offline'));
    await o.refreshOwnedPacks();
    expect(o.getOwnedPacks()).toEqual(['family']);
  });
});
